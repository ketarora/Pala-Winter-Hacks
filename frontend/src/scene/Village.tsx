import * as THREE from 'three';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { Level } from '../engine';

export interface SceneField {
  id: string; x: number; z: number; w: number; d: number;
  color: string; level: Level; frost: number; selected: boolean;
}

export interface SceneProps {
  fields: SceneField[];
  cloudPct: number;
  windKmh: number;
  meanFrost: number;
  dawn: number; // 0..1 after 06:00
  packet: { fieldId: string; house: number; key: number } | null;
  houses: { x: number; z: number }[];
  hub: [number, number, number];
  reducedMotion: boolean;
  preset: number;
  onSelect: (id: string | null) => void;
  onLowFps: () => void;
}

/* ------------------------------ shaders ------------------------------ */

const NOISE = /* glsl */ `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(11.3, 7.7); a *= 0.5; }
  return v;
}
`;

const FIELD_VS = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying float vTop;
void main(){
  vUv = uv;
  vTop = normal.y;
  mat3 nm = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
  vNormalW = normalize(nm * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FIELD_FS = /* glsl */ `
uniform float uFrost;
uniform float uLevel;
uniform float uTime;
uniform float uHover;
uniform float uSelected;
uniform vec3 uCropColor;
varying vec2 vUv;
varying vec3 vNormalW;
varying float vTop;
${NOISE}
void main(){
  // crop rows
  float rows = smoothstep(0.35, 0.65, abs(sin(vUv.x * 3.14159265 * 9.0)));
  vec3 base = mix(uCropColor * 0.26, uCropColor * 0.95, rows);
  vec2 edge = min(vUv, 1.0 - vUv);
  float edgeDist = min(edge.x, edge.y);
  float inside = smoothstep(0.0, 0.045, edgeDist);
  base = mix(vec3(0.10, 0.075, 0.11), base, inside);

  float topMask = smoothstep(0.5, 0.9, vTop);

  // frost crystals: grow from the field edges inward as uFrost rises
  vec2 p = vUv * vec2(13.0, 9.0);
  float n = fbm(p) * 0.62 + fbm(p * 2.6 + 3.7) * 0.38;
  float edgeBias = (1.0 - smoothstep(0.0, 0.30, edgeDist)) * 0.62;
  float cov = uFrost * 1.12 - 0.10 + edgeBias * uFrost;
  float fm = smoothstep(n - 0.07, n + 0.07, cov) * topMask;
  float crystal = pow(max(0.0, noise(vUv * 110.0 + vec2(uTime * 0.35, 0.0))), 7.0) * fm;
  // ice needles stretched across the rows
  float needles = smoothstep(0.60, 0.78, noise(vec2(vUv.x * 70.0, vUv.y * 12.0) + 4.2)) * fm;
  vec3 ice = vec3(0.85, 0.945, 1.0);

  float ld = max(dot(normalize(vNormalW), normalize(vec3(-0.35, 0.8, -0.45))), 0.0);
  float shade = 0.55 + 0.55 * ld;
  vec3 col = mix(base, ice, clamp(fm * 0.92 + needles * 0.35, 0.0, 1.0)) * shade;
  col += ice * crystal * (0.5 + 1.5 * uFrost);

  // level rim (diamond colour echoes the badge)
  float rim = smoothstep(0.465, 0.5, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5))) * inside * topMask;
  vec3 lc = uLevel > 1.5 ? vec3(1.0, 0.31, 0.48) : (uLevel > 0.5 ? vec3(0.918, 0.78, 0.243) : vec3(0.235, 0.769, 0.659));
  float pulse = uLevel > 0.5 ? 0.70 + 0.30 * sin(uTime * 2.4) : 0.45;
  col += lc * rim * pulse * (uLevel > 0.5 ? 1.25 : 0.32);

  // selection / hover line
  float outl = smoothstep(0.482, 0.5, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5))) * topMask;
  col += vec3(0.85, 0.945, 1.0) * outl * (uSelected * 0.95 + uHover * 0.45);

  gl_FragColor = vec4(col, 1.0);
}
`;

const SKY_VS = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FS = /* glsl */ `
uniform float uDawn;
varying vec3 vDir;
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 zenith = vec3(0.022, 0.040, 0.110);
  vec3 horizon = vec3(0.085, 0.130, 0.285);
  vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.55, h));
  // cold moon glow on the left, warm pre-dawn glow on the right
  float west = smoothstep(-0.15, -0.95, vDir.x);
  float east = smoothstep(0.15, 0.95, vDir.x);
  col += vec3(0.10, 0.16, 0.30) * west * (1.0 - smoothstep(0.0, 0.45, h)) * 0.55;
  col = mix(col, vec3(0.52, 0.33, 0.25), uDawn * east * (1.0 - smoothstep(0.0, 0.26, h)) * 0.62);
  col += vec3(0.08, 0.12, 0.24) * exp(-abs(h) * 16.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

const MIST_VS = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const MIST_FS = /* glsl */ `
uniform float uTime;
uniform float uDensity;
uniform float uSpeed;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.05 + vec2(5.2, 1.3); a *= 0.5; }
  return v;
}
void main(){
  vec2 p = vec2(vUv.x * 3.4 + uTime * uSpeed * 0.014, vUv.y * 2.4);
  float n = fbm(p);
  float a = smoothstep(0.46, 0.86, n) * 0.22 * uDensity;
  vec2 e = smoothstep(vec2(0.0), vec2(0.14), vUv) * smoothstep(vec2(0.0), vec2(0.14), 1.0 - vUv);
  a *= e.x * e.y;
  gl_FragColor = vec4(vec3(0.60, 0.76, 0.95), a);
}
`;

/* ------------------------------ helpers ------------------------------ */

let _glow: THREE.Texture | null = null;
function glowTexture(): THREE.Texture {
  if (_glow) return _glow;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  _glow = new THREE.CanvasTexture(c);
  return _glow;
}

function quad(a: THREE.Vector3, m: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const u = 1 - t;
  return new THREE.Vector3(
    u * u * a.x + 2 * u * t * m.x + t * t * b.x,
    u * u * a.y + 2 * u * t * m.y + t * t * b.y,
    u * u * a.z + 2 * u * t * m.z + t * t * b.z,
  );
}

/* ------------------------------ field mesh ------------------------------ */

function FieldMesh({ f, reducedMotion, onSelect }: { f: SceneField; reducedMotion: boolean; onSelect: (id: string | null) => void }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const [hover, setHover] = useState(false);
  const uniforms = useMemo(() => ({
    uFrost: { value: 0 }, uLevel: { value: 0 }, uTime: { value: 0 }, uHover: { value: 0 }, uSelected: { value: 0 },
    uCropColor: { value: new THREE.Color(f.color) },
  }), [f.color]);

  useFrame((state) => {
    const m = mat.current;
    if (!m) return;
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    m.uniforms.uTime.value = t;
    m.uniforms.uFrost.value = f.frost;
    m.uniforms.uLevel.value = f.level === 'RED' ? 2 : f.level === 'AMBER' ? 1 : 0;
    m.uniforms.uSelected.value = f.selected ? 1 : 0;
    m.uniforms.uHover.value = hover ? 1 : 0;
  });

  return (
    <mesh
      position={[f.x, 0.09, f.z]}
      onClick={(e) => { e.stopPropagation(); onSelect(f.id); }}
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { setHover(false); document.body.style.cursor = 'auto'; }}
    >
      <boxGeometry args={[f.w, 0.18, f.d]} />
      <shaderMaterial ref={mat} vertexShader={FIELD_VS} fragmentShader={FIELD_FS} uniforms={uniforms} />
    </mesh>
  );
}

/** Light column + ground ring over the selected field. */
function SelectedBeam({ field }: { field: SceneField }) {
  const ring = useRef<THREE.Mesh>(null);
  const beam = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (ring.current) {
      const s = 1 + 0.04 * Math.sin(t * 3.2);
      ring.current.scale.set(s, s, 1);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.3 * Math.sin(t * 3.2);
    }
    if (beam.current) (beam.current.material as THREE.MeshBasicMaterial).opacity = 0.085 + 0.03 * Math.sin(t * 2.0);
  });
  return (
    <group position={[field.x, 0, field.z]}>
      <mesh ref={beam} position={[0, 3.6, 0]}>
        <cylinderGeometry args={[0.16, field.w * 0.46, 7.2, 28, 1, true]} />
        <meshBasicMaterial color="#D9F1FF" transparent opacity={0.09} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.26, 0]}>
        <ringGeometry args={[field.w * 0.56, field.w * 0.585, 64]} />
        <meshBasicMaterial color="#D9F1FF" transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

/* ------------------------------ scene pieces ------------------------------ */

function SkyDome({ dawn }: { dawn: number }) {
  const uniforms = useMemo(() => ({ uDawn: { value: 0 } }), []);
  useFrame(() => { uniforms.uDawn.value = dawn; });
  return (
    <mesh scale={[-1, 1, 1]}>
      <sphereGeometry args={[170, 36, 24]} />
      <shaderMaterial vertexShader={SKY_VS} fragmentShader={SKY_FS} uniforms={uniforms} side={THREE.BackSide} depthWrite={false} />
    </mesh>
  );
}

function Stars({ cloudPct }: { cloudPct: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const n = 900;
    const pos = new Float32Array(n * 3);
    let s = 987654321;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < n; i++) {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(0.03 + rnd() * 0.78); // dense near the horizon band
      const r = 140;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi) + 1.5;
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);
  const opacity = 0.12 + 0.88 * (1 - Math.min(100, Math.max(0, cloudPct)) / 100);
  return (
    <points geometry={geo}>
      <pointsMaterial map={glowTexture()} color="#d9f1ff" size={3.4} sizeAttenuation transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

function Moon() {
  return (
    <group position={[-30, 20, -82]}>
      <mesh>
        <sphereGeometry args={[3.2, 24, 16]} />
        <meshBasicMaterial color="#eaf5ff" />
      </mesh>
      <sprite scale={[30, 30, 1]}>
        <spriteMaterial map={glowTexture()} color="#9fc4ff" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </group>
  );
}

function Hills() {
  const mounds: [number, number, number, number, number, number][] = [
    [-66, -2, -62, 26, 7, 12], [-34, -1, -56, 22, 5.5, 10], [0, -2, -60, 28, 6.5, 11],
    [34, -1, -54, 22, 5, 10], [68, -2, -64, 28, 8, 12],
  ];
  return (
    <group>
      {mounds.map(([x, y, z, sx, sy, sz], i) => (
        <mesh key={i} position={[x, y, z]} scale={[sx, sy, sz]}>
          <sphereGeometry args={[1, 20, 12]} />
          <meshStandardMaterial color="#0c1533" roughness={1} flatShading />
        </mesh>
      ))}
    </group>
  );
}

const TREES: [number, number, number][] = [
  [-14.2, -6.2, 1.05], [-15.4, 1.2, 0.9], [-13.8, 6.6, 1.2], [14.6, -6.0, 1.0], [15.8, 0.4, 1.15], [14.0, 6.0, 0.95],
  [-9.0, -11.2, 0.9], [8.6, -11.4, 1.05], [12.2, -12.0, 0.85], [-12.8, -11.6, 1.1], [5.0, -12.4, 0.8], [-4.8, -12.6, 0.95],
];

function Trees() {
  return (
    <group>
      {TREES.map(([x, z, s], i) => (
        <group key={i} position={[x, 0, z]} scale={s}>
          <mesh position={[0, 0.5, 0]}>
            <cylinderGeometry args={[0.11, 0.16, 1.0, 6]} />
            <meshStandardMaterial color="#2a2030" roughness={1} />
          </mesh>
          <mesh position={[0, 1.6, 0]}>
            <coneGeometry args={[0.9, 1.7, 7]} />
            <meshStandardMaterial color="#213747" roughness={1} flatShading />
          </mesh>
          <mesh position={[0, 2.45, 0]}>
            <coneGeometry args={[0.62, 1.25, 7]} />
            <meshStandardMaterial color="#33566a" roughness={1} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Houses({ houses }: { houses: { x: number; z: number }[] }) {
  const tex = glowTexture();
  return (
    <group>
      {houses.map((h, i) => (
        <group key={i} position={[h.x, 0, h.z]}>
          <mesh position={[0, 0.55, 0]}>
            <boxGeometry args={[1.7, 1.1, 1.4]} />
            <meshStandardMaterial color="#3a2f3c" roughness={1} />
          </mesh>
          <mesh position={[0, 1.45, 0]} rotation-y={Math.PI / 4}>
            <coneGeometry args={[1.35, 0.8, 4]} />
            <meshStandardMaterial color="#2a2230" roughness={1} />
          </mesh>
          {[-0.42, 0.42].map((dx) => (
            <group key={dx}>
              <mesh position={[dx, 0.58, 0.71]}>
                <planeGeometry args={[0.3, 0.32]} />
                <meshBasicMaterial color="#ffbe58" />
              </mesh>
              <sprite position={[dx, 0.58, 0.8]} scale={[1.0, 1.0, 1]}>
                <spriteMaterial map={tex} color="#ffb347" transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} />
              </sprite>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}

function Hub({ hub, reducedMotion, packet }: { hub: [number, number, number]; reducedMotion: boolean; packet: SceneProps['packet'] }) {
  const ring = useRef<THREE.Mesh>(null);
  const tex = glowTexture();
  useFrame((state) => {
    if (ring.current && !reducedMotion) ring.current.rotation.z = state.clock.elapsedTime * 0.35;
  });
  return (
    <group position={[hub[0], 0, hub[2]]}>
      <mesh position={[0, 0.25, 0]}>
        <cylinderGeometry args={[1.5, 1.7, 0.5, 10]} />
        <meshStandardMaterial color="#2a2440" roughness={1} />
      </mesh>
      <mesh position={[0, 1.9, 0]}>
        <boxGeometry args={[0.95, 3.0, 0.95]} />
        <meshStandardMaterial color="#2e3a60" roughness={0.9} />
      </mesh>
      <mesh position={[0, 3.48, 0]} rotation-y={Math.PI / 4}>
        <coneGeometry args={[0.95, 0.55, 4]} />
        <meshStandardMaterial color="#232c4c" roughness={0.9} />
      </mesh>
      <mesh position={[0, 3.95, 0]}>
        <sphereGeometry args={[0.2, 16, 12]} />
        <meshBasicMaterial color="#ffd88a" />
      </mesh>
      <sprite position={[0, 3.95, 0.1]} scale={[3.6, 3.6, 1]}>
        <spriteMaterial map={tex} color="#ffb347" transparent opacity={0.75} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <mesh ref={ring} position={[0, 3.95, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.78, 0.025, 8, 48]} />
        <meshBasicMaterial color="#D9F1FF" />
      </mesh>
      {packet ? <RingPulse hub={[hub[0], 3.95, hub[2]]} packetKey={packet.key} /> : null}
    </group>
  );
}

function RingPulse({ hub, packetKey }: { hub: [number, number, number]; packetKey: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const start = useRef(performance.now());
  useEffect(() => { start.current = performance.now(); }, [packetKey]);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const t = (performance.now() - start.current) / 1300;
    if (t >= 1) { m.visible = false; return; }
    m.visible = true;
    const s = 1 + t * 9;
    m.scale.set(s, s, 1);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - t);
  });
  return (
    <mesh ref={ref} position={[hub[0], hub[1], hub[2]]} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[0.85, 1.0, 48]} />
      <meshBasicMaterial color="#ffcf7a" transparent opacity={0.8} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

const TRAIL = 7;

function Packet({ hub, houses, packet }: { hub: [number, number, number]; houses: { x: number; z: number }[]; packet: SceneProps['packet'] }) {
  const sprite = useRef<THREE.Sprite>(null);
  const arrive = useRef<THREE.Sprite>(null);
  const trail = useRef<(THREE.Sprite | null)[]>([]);
  const start = useRef(-1);
  const house = useRef(0);

  useEffect(() => {
    if (packet) { start.current = performance.now(); house.current = packet.house; }
  }, [packet]);

  useFrame(() => {
    const el = sprite.current;
    const ar = arrive.current;
    if (!el || !ar) return;
    const t = (performance.now() - start.current) / 1400;
    const h = houses[house.current % houses.length];
    const a = new THREE.Vector3(hub[0], 3.95, hub[2]);
    const b = new THREE.Vector3(h.x, 0.72, h.z + 0.85);
    const m = new THREE.Vector3((a.x + b.x) / 2, 8.8, (a.z + b.z) / 2);

    for (let i = 0; i < TRAIL; i++) {
      const sp = trail.current[i];
      if (!sp) continue;
      const tt = t - (i + 1) * 0.035;
      if (t >= 0 && t < 1.05 && tt > 0) {
        sp.visible = true;
        sp.position.copy(quad(a, m, b, tt));
        const k = 1 - (i + 1) / (TRAIL + 1);
        sp.scale.set(0.2 + 1.1 * k, 0.2 + 1.1 * k, 1);
        (sp.material as THREE.SpriteMaterial).opacity = 0.55 * k;
      } else sp.visible = false;
    }

    if (start.current < 0 || t > 2.6) { el.visible = false; ar.visible = false; if (t > 2.6) start.current = -1; return; }
    if (t < 1) { el.visible = true; el.position.copy(quad(a, m, b, Math.max(0, t))); }
    else el.visible = false;
    if (t >= 1) {
      const k = (t - 1) / 1.6;
      ar.visible = k < 1;
      ar.position.copy(b);
      const s = 1.2 + k * 2.8;
      ar.scale.set(s, s, 1);
      (ar.material as THREE.SpriteMaterial).opacity = 0.85 * (1 - k);
    } else ar.visible = false;
  });

  return (
    <>
      {Array.from({ length: TRAIL }).map((_, i) => (
        <sprite key={i} ref={(r) => { trail.current[i] = r; }} visible={false}>
          <spriteMaterial map={glowTexture()} color="#ffbf66" transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      ))}
      <sprite ref={sprite} visible={false} scale={[1.8, 1.8, 1]}>
        <spriteMaterial map={glowTexture()} color="#ffe0a6" transparent opacity={0.98} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <sprite ref={arrive} visible={false}>
        <spriteMaterial map={glowTexture()} color="#ffb347" transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </>
  );
}

function Mist({ density, speed, reducedMotion }: { density: number; speed: number; reducedMotion: boolean }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uDensity: { value: 0.5 }, uSpeed: { value: 1 } }), []);
  useFrame((state) => {
    const m = mat.current;
    if (!m) return;
    m.uniforms.uTime.value = reducedMotion ? 0 : state.clock.elapsedTime;
    m.uniforms.uDensity.value = density;
    m.uniforms.uSpeed.value = reducedMotion ? 0 : speed;
  });
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.55, 0.5]} renderOrder={2}>
      <planeGeometry args={[72, 48]} />
      <shaderMaterial ref={mat} vertexShader={MIST_VS} fragmentShader={MIST_FS} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

/** Slow ice dust in the air. Opacity follows the night's mean frost. */
function Sparkles({ intensity, reducedMotion }: { intensity: number; reducedMotion: boolean }) {
  const N = 240;
  const { geo, seed } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const sd = new Float32Array(N);
    let s = 424242;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rnd() - 0.5) * 26;
      pos[i * 3 + 1] = 0.3 + rnd() * 3.6;
      pos[i * 3 + 2] = -11 + rnd() * 18;
      sd[i] = rnd() * 6.28;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return { geo: g, seed: sd };
  }, []);
  const ref = useRef<THREE.Points>(null);
  const mat = useRef<THREE.PointsMaterial>(null);
  useFrame((state) => {
    const pts = ref.current;
    if (!pts) return;
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    const attr = pts.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < N; i++) {
      arr[i * 3] += Math.sin(t * 0.4 + seed[i]) * 0.0018;
      arr[i * 3 + 1] += Math.cos(t * 0.6 + seed[i]) * 0.0012;
    }
    attr.needsUpdate = true;
    if (mat.current) mat.current.opacity = 0.10 + 0.55 * intensity;
  });
  return (
    <points ref={ref} geometry={geo} renderOrder={3}>
      <pointsMaterial ref={mat} map={glowTexture()} color="#d9f1ff" size={0.42} sizeAttenuation transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

/* ------------------------------ camera ------------------------------ */

const CAM_PRESETS: { pos: [number, number, number]; target: [number, number, number] }[] = [
  { pos: [0, 11.5, 24], target: [0, 2.6, -4] },
  { pos: [13.5, 2.2, 11], target: [0, 1.6, -3] },
  { pos: [-3.8, 4.6, 13.5], target: [0, 0.4, 0.8] },
];

function CameraRig({ preset }: { preset: number }) {
  const controls = useThree((s) => s.controls) as unknown as { object: THREE.PerspectiveCamera; target: THREE.Vector3; update: () => void } | null;
  const size = useThree((s) => s.size);
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; at: number } | null>(null);
  const lastKey = useRef('');
  useEffect(() => {
    if (!controls) return;
    // Pull the camera back on narrow (portrait) viewports so the whole village stays in frame.
    const aspect = size.width / Math.max(1, size.height);
    const pull = aspect < 1.3 ? Math.min(1.95, 1.3 / aspect) : 1;
    const key = `${preset}|${Math.round(aspect * 100)}`;
    if (key === lastKey.current) return;
    lastKey.current = key;
    const p = CAM_PRESETS[(preset - 1) % CAM_PRESETS.length];
    goal.current = {
      pos: new THREE.Vector3(p.pos[0] * pull, p.pos[1] * (1 + (pull - 1) * 0.4), p.pos[2] * pull),
      target: new THREE.Vector3(...p.target),
      at: performance.now(),
    };
  }, [preset, controls, size.width, size.height]);
  useFrame(() => {
    if (!controls) return;
    const g = goal.current;
    if (g) {
      controls.object.position.lerp(g.pos, 0.07);
      controls.target.lerp(g.target, 0.07);
      controls.update();
      if (controls.object.position.distanceTo(g.pos) < 0.06 || performance.now() - g.at > 2600) goal.current = null;
    }
  });
  return (
    <OrbitControls
      makeDefault
      target={[0, 2.6, -4]}
      enablePan={false}
      enableDamping
      dampingFactor={0.08}
      minDistance={6}
      maxDistance={48}
      minPolarAngle={0.25}
      maxPolarAngle={1.46}
      autoRotate={false}
    />
  );
}

function FpsProbe({ onLow }: { onLow: () => void }) {
  const acc = useRef({ t: 0, n: 0, done: false });
  useFrame((_, dt) => {
    const a = acc.current;
    if (a.done) return;
    a.t += dt;
    a.n++;
    if (a.t > 4.5) {
      a.done = true;
      if (a.n / a.t < 18) onLow();
    }
  });
  return null;
}

/* ------------------------------ scene ------------------------------ */

export function VillageScene({ fields, cloudPct, windKmh, meanFrost, dawn, packet, houses, hub, reducedMotion, preset, onSelect, onLowFps }: SceneProps) {
  const selected = fields.find((f) => f.selected) ?? null;
  return (
    <>
      <color attach="background" args={['#060b1c']} />
      <SkyDome dawn={dawn} />
      <Stars cloudPct={cloudPct} />
      <Moon />
      <ambientLight intensity={0.8} color="#6f7fb8" />
      <directionalLight position={[-30, 24, -60]} intensity={2.6} color="#bdd4ff" />
      <pointLight position={[hub[0], 4.0, hub[2] + 0.6]} intensity={24} distance={22} decay={2} color="#ffb347" />

      <Hills />
      <Trees />

      {/* ground: dark soil with a soft moonlit pool in the middle */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]}>
        <planeGeometry args={[220, 220]} />
        <meshStandardMaterial color="#1a1425" roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.0, -1.5]}>
        <circleGeometry args={[19, 48]} />
        <meshBasicMaterial color="#2c3d78" transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>

      {fields.map((f) => (
        <FieldMesh key={f.id} f={f} reducedMotion={reducedMotion} onSelect={onSelect} />
      ))}
      {selected ? <SelectedBeam field={selected} /> : null}

      <Houses houses={houses} />
      <Hub hub={hub} reducedMotion={reducedMotion} packet={packet} />
      <Packet hub={hub} houses={houses} packet={packet} />
      <Mist density={0.45 + meanFrost * 0.75} speed={Math.max(0.3, windKmh)} reducedMotion={reducedMotion} />
      <Sparkles intensity={meanFrost} reducedMotion={reducedMotion} />

      <CameraRig preset={preset} />
      <FpsProbe onLow={onLowFps} />
    </>
  );
}
