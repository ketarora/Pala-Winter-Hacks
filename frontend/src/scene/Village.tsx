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
  hour: number; // 0..14 -> 18:00 .. 08:00 IST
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

// uNight: 1 = deep night, 0 = full daylight. uWarmEast / uWarmWest: sunrise / sunset band strength.
const SKY_FS = /* glsl */ `
uniform float uNight;
uniform float uWarmEast;
uniform float uWarmWest;
uniform vec3 uMoonDir;
varying vec3 vDir;
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  float dayMix = 1.0 - uNight;
  vec3 zenith = mix(vec3(0.018, 0.032, 0.096), vec3(0.125, 0.205, 0.400), dayMix);
  vec3 horizon = mix(vec3(0.070, 0.108, 0.245), vec3(0.470, 0.470, 0.600), dayMix);
  vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.55, h));

  // cool halo around wherever the moon is
  float m = max(dot(normalize(vDir), normalize(uMoonDir)), 0.0);
  col += vec3(0.10, 0.15, 0.30) * pow(m, 12.0) * (0.25 + 0.75 * uNight);
  col += vec3(0.05, 0.08, 0.18) * pow(m, 3.0) * uNight * 0.35;

  // sunset fire in the west (-x), sunrise fire in the east (+x); tall enough to show above the hills
  float east = smoothstep(-0.05, 0.78, vDir.x);
  float west = smoothstep(-0.05, 0.78, -vDir.x);
  float low = 1.0 - smoothstep(0.0, 0.42, h);
  col = mix(col, vec3(0.98, 0.56, 0.30), clamp(uWarmEast * east * low, 0.0, 1.0));
  col = mix(col, vec3(0.74, 0.35, 0.23), clamp(uWarmWest * west * low, 0.0, 1.0));
  col += vec3(0.30, 0.15, 0.06) * uWarmEast * east * pow(low, 3.0);
  col += vec3(0.22, 0.10, 0.05) * uWarmWest * west * pow(low, 3.0);

  // thin bright horizon line
  col += vec3(0.05, 0.08, 0.16) * exp(-abs(h) * 16.0) * uNight;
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

/* ------------------------------ textures ------------------------------ */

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

let _moon: THREE.Texture | null = null;
function moonTexture(): THREE.Texture {
  if (_moon) return _moon;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e6edf9'; g.fillRect(0, 0, 512, 256);
  let s = 7731;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  // maria: soft darker seas
  for (let i = 0; i < 18; i++) {
    const x = 70 + rnd() * 372, y = 40 + rnd() * 172, r = 14 + rnd() * 40;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(150,164,190,0.50)');
    gr.addColorStop(1, 'rgba(150,164,190,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // craters: small bright spots with a darker rim
  for (let i = 0; i < 48; i++) {
    const x = rnd() * 512, y = 36 + rnd() * 184, r = 1.5 + rnd() * 5;
    g.fillStyle = 'rgba(255,255,255,0.45)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(138,152,178,0.45)'; g.lineWidth = 1.1;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  }
  _moon = new THREE.CanvasTexture(c);
  return _moon;
}

let _ground: THREE.Texture | null = null;
function groundTexture(): THREE.Texture {
  if (_ground) return _ground;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#221a2c'; g.fillRect(0, 0, 256, 256);
  let s = 4242;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 520; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = 3 + rnd() * 22;
    const dark = rnd() > 0.45;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, dark ? 'rgba(12,9,20,0.34)' : 'rgba(58,46,74,0.26)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  _ground = new THREE.CanvasTexture(c);
  _ground.wrapS = _ground.wrapT = THREE.RepeatWrapping;
  _ground.repeat.set(7, 7);
  _ground.colorSpace = THREE.SRGBColorSpace;
  return _ground;
}

/* ------------------------------ helpers ------------------------------ */

function quad(a: THREE.Vector3, m: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const u = 1 - t;
  return new THREE.Vector3(
    u * u * a.x + 2 * u * t * m.x + t * t * b.x,
    u * u * a.y + 2 * u * t * m.y + t * t * b.y,
    u * u * a.z + 2 * u * t * m.z + t * t * b.z,
  );
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------ the night, hour by hour ------------------------------ */

// [hourIndex (18:00 = 0 .. 08:00 = 14), night, warmEast, warmWest, starFade]
const SKY_KEYS: [number, number, number, number, number][] = [
  [0, 0.50, 0.0, 0.92, 0.22],  // 18:00  dusk: fire still in the west, moon just rising
  [1, 0.80, 0.0, 0.46, 0.56],  // 19:00
  [2, 0.92, 0.0, 0.14, 0.76],  // 20:00
  [3, 1.00, 0.0, 0.03, 0.86],  // 21:00  deep night
  [10, 1.00, 0.0, 0.0, 0.86],  // 04:00
  [11, 0.95, 0.07, 0.0, 0.78], // 05:00  first grey in the east
  [12, 0.84, 0.34, 0.0, 0.42], // 06:00
  [13, 0.68, 0.74, 0.0, 0.10], // 07:00
  [14, 0.46, 1.00, 0.0, 0.00], // 08:00  sunrise
];

interface SkyVals { night: number; warmEast: number; warmWest: number; starFade: number; moonVis: number; moon: [number, number, number] }

function skyForHour(hour: number): SkyVals {
  const h = Math.max(0, Math.min(14, hour));
  let a = SKY_KEYS[0];
  let b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    if (h >= SKY_KEYS[i][0] && h <= SKY_KEYS[i + 1][0]) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
  }
  const k = b[0] === a[0] ? 0 : (h - a[0]) / (b[0] - a[0]);
  const lerp = (x: number, y: number) => x + (y - x) * k;

  // The moon rises in the east (+x) at 18:00, arcs across the north sky and is low in the west by 07:00.
  const p = Math.max(0, Math.min(1, h / 13));
  const az = ((72 - 144 * p) * Math.PI) / 180;
  const el = ((5 + 6.2 * Math.sin(Math.PI * p)) * Math.PI) / 180;
  const R = 96;
  const moon: [number, number, number] = [R * Math.cos(el) * Math.sin(az), R * Math.sin(el) + 2, -R * Math.cos(el) * Math.cos(az)];
  const moonVis = smooth(0.06, 0.15, p) * (1 - smooth(0.86, 0.96, p));

  return { night: lerp(a[1], b[1]), warmEast: lerp(a[2], b[2]), warmWest: lerp(a[3], b[3]), starFade: lerp(a[4], b[4]), moonVis, moon };
}

const CAM_POS = new THREE.Vector3(0, 11.5, 24);
const AMB_NIGHT = new THREE.Color('#6c7cb6');
const AMB_DAY = new THREE.Color('#c9b2c2');

function makeStars(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = 900;
  const pos = new Float32Array(n * 3);
  let s = 987654321;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < n; i++) {
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(0.05 + rnd() * 0.80);
    const r = 140;
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.cos(phi);
    pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return g;
}

/** Sky dome, stars, moon and all lights. Everything follows the scrubber hour; values ease toward the target. */
function Atmosphere({ hour, cloudPct, reducedMotion }: { hour: number; cloudPct: number; reducedMotion: boolean }) {
  const u = useMemo(() => ({
    uNight: { value: 1 }, uWarmEast: { value: 0 }, uWarmWest: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(-0.35, 0.17, -0.92) },
  }), []);
  const starGeo = useMemo(makeStars, []);
  const pole = useMemo(
    () => new THREE.Vector3(0, Math.sin((29.15 * Math.PI) / 180), -Math.cos((29.15 * Math.PI) / 180)).normalize(),
    [],
  );

  const moonGroup = useRef<THREE.Group>(null);
  const haloBig = useRef<THREE.Sprite>(null);
  const haloTight = useRef<THREE.Sprite>(null);
  const moonLight = useRef<THREE.DirectionalLight>(null);
  const eastLight = useRef<THREE.DirectionalLight>(null);
  const westLight = useRef<THREE.DirectionalLight>(null);
  const ambient = useRef<THREE.AmbientLight>(null);
  const starsGroup = useRef<THREE.Group>(null);
  const starsMat = useRef<THREE.PointsMaterial>(null);

  const cur = useRef({ night: 1, warmEast: 0, warmWest: 0, starFade: 0.86, moonVis: 1, moon: new THREE.Vector3(9, 20, -94) });
  const tmpV = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    const target = skyForHour(hour);
    const c = cur.current;
    const k = 1 - Math.exp(-Math.min(0.08, dt) * 7);
    c.night += (target.night - c.night) * k;
    c.warmEast += (target.warmEast - c.warmEast) * k;
    c.warmWest += (target.warmWest - c.warmWest) * k;
    c.starFade += (target.starFade - c.starFade) * k;
    c.moonVis += (target.moonVis - c.moonVis) * k;
    c.moon.lerp(tmpV.set(target.moon[0], target.moon[1], target.moon[2]), k);

    u.uNight.value = c.night;
    u.uWarmEast.value = c.warmEast;
    u.uWarmWest.value = c.warmWest;
    u.uMoonDir.value.copy(c.moon).sub(CAM_POS).normalize();

    if (moonGroup.current) {
      moonGroup.current.position.copy(c.moon);
      moonGroup.current.visible = c.moonVis > 0.015;
    }
    if (haloBig.current) (haloBig.current.material as THREE.SpriteMaterial).opacity = 0.34 * c.moonVis;
    if (haloTight.current) (haloTight.current.material as THREE.SpriteMaterial).opacity = 0.5 * c.moonVis;

    if (moonLight.current) {
      moonLight.current.position.copy(c.moon);
      moonLight.current.intensity = (0.22 + 2.7 * c.night) * c.moonVis;
    }
    const dayMix = 1 - c.night;
    if (ambient.current) {
      ambient.current.intensity = 0.86 + 0.85 * dayMix;
      ambient.current.color.copy(AMB_NIGHT).lerp(AMB_DAY, dayMix);
    }
    if (eastLight.current) eastLight.current.intensity = c.warmEast * 2.7;
    if (westLight.current) westLight.current.intensity = c.warmWest * 1.9;

    // the star field turns around the north celestial pole, 15 degrees per hour
    if (starsGroup.current) starsGroup.current.quaternion.setFromAxisAngle(pole, (-hour * Math.PI) / 12);
    if (starsMat.current) {
      starsMat.current.opacity = (0.10 + 0.9 * (1 - cloudPct / 100)) * c.starFade * (0.35 + 0.65 * c.night);
    }
  });

  // set the initial look before the first frame so there is no flash of the wrong sky
  const initial = useMemo(() => skyForHour(hour), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <ambientLight ref={ambient} intensity={0.75 + 0.95 * (1 - initial.night)} color="#6c7cb6" />
      <directionalLight ref={moonLight} position={initial.moon} intensity={2.6 * initial.moonVis} color="#bdd4ff" />
      <directionalLight ref={eastLight} position={[75, 10, -35]} intensity={initial.warmEast * 2.7} color="#ffb27a" />
      <directionalLight ref={westLight} position={[-75, 8, -35]} intensity={initial.warmWest * 1.9} color="#ff9560" />

      <mesh>
        <sphereGeometry args={[170, 36, 24]} />
        <shaderMaterial vertexShader={SKY_VS} fragmentShader={SKY_FS} uniforms={u} side={THREE.BackSide} depthWrite={false} />
      </mesh>

      <group ref={starsGroup}>
        <points geometry={starGeo}>
          <pointsMaterial ref={starsMat} map={glowTexture()} color="#d9f1ff" size={3.2} sizeAttenuation transparent opacity={0.8} depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
      </group>

      <group ref={moonGroup} position={initial.moon}>
        <mesh>
          <sphereGeometry args={[3.3, 40, 28]} />
          <meshBasicMaterial map={moonTexture()} color="#f4f8ff" />
        </mesh>
        <sprite ref={haloBig} scale={[34, 34, 1]}>
          <spriteMaterial map={glowTexture()} color="#9fc4ff" transparent opacity={0.34} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
        <sprite ref={haloTight} scale={[11, 11, 1]}>
          <spriteMaterial map={glowTexture()} color="#e4eeff" transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      </group>
    </>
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

/* ------------------------------ the village ------------------------------ */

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

// [x, z, scale, roundCanopy, tint]
const TREES: [number, number, number, boolean, number][] = [
  [-14.4, -6.2, 1.05, false, 0], [-15.6, 1.2, 0.95, true, 1], [-13.8, 6.6, 1.2, false, 0], [14.8, -6.0, 1.0, true, 0],
  [16.0, 0.4, 1.15, false, 0], [14.0, 6.0, 0.95, true, 1], [-9.2, -11.4, 0.9, true, 0], [8.8, -11.6, 1.05, false, 0],
  [12.4, -12.2, 0.85, true, 1], [-13.0, -11.8, 1.1, false, 0], [5.0, -12.6, 0.8, true, 0], [-4.8, -12.8, 0.95, false, 0],
  [-18.5, -1.5, 1.1, true, 0], [18.2, -2.8, 1.05, false, 0],
];

function Tree({ spec }: { spec: [number, number, number, boolean, number] }) {
  const [x, z, s, round, tint] = spec;
  const c1 = round ? (tint > 0.5 ? '#2d4755' : '#26414d') : '#223a4b';
  const c2 = round ? '#3a5b69' : '#33576c';
  return (
    <group position={[x, 0, z]} scale={s}>
      <mesh position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.09, 0.15, 1.0, 6]} />
        <meshStandardMaterial color="#2a2030" roughness={1} />
      </mesh>
      {round ? (
        <>
          <mesh position={[0, 1.52, 0]}>
            <icosahedronGeometry args={[0.72, 1]} />
            <meshStandardMaterial color={c1} roughness={1} flatShading />
          </mesh>
          <mesh position={[0.42, 1.3, 0.18]}>
            <icosahedronGeometry args={[0.5, 1]} />
            <meshStandardMaterial color={c1} roughness={1} flatShading />
          </mesh>
          <mesh position={[-0.38, 1.4, -0.12]}>
            <icosahedronGeometry args={[0.52, 1]} />
            <meshStandardMaterial color={c2} roughness={1} flatShading />
          </mesh>
        </>
      ) : (
        <>
          <mesh position={[0, 1.55, 0]}>
            <coneGeometry args={[0.8, 1.6, 7]} />
            <meshStandardMaterial color={c1} roughness={1} flatShading />
          </mesh>
          <mesh position={[0, 2.4, 0]}>
            <coneGeometry args={[0.55, 1.2, 7]} />
            <meshStandardMaterial color={c2} roughness={1} flatShading />
          </mesh>
        </>
      )}
    </group>
  );
}

function Gable({ w, rise, color, z }: { w: number; rise: number; color: string; z: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-w / 2, 0, 0, w / 2, 0, 0, 0, rise, 0]), 3));
    g.computeVertexNormals();
    return g;
  }, [w, rise]);
  return (
    <mesh geometry={geo} position={[0, 0, z]}>
      <meshStandardMaterial color={color} roughness={1} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Smoke({ x, y, z, reducedMotion }: { x: number; y: number; z: number; reducedMotion: boolean }) {
  const refs = useRef<(THREE.Sprite | null)[]>([]);
  const seed = useRef(0.5 + (x * 0.37 + z * 0.21) % 1);
  useFrame((state) => {
    const t = reducedMotion ? 2.0 : state.clock.elapsedTime + seed.current * 5;
    for (let i = 0; i < 5; i++) {
      const s = refs.current[i];
      if (!s) continue;
      const ph = (t * 0.2 + i / 5) % 1;
      s.position.set(x + ph * 0.55 + Math.sin(ph * 5.0 + i) * 0.26 * ph, y + ph * 2.4, z + Math.cos(ph * 3.0 + i) * 0.12);
      const sc = 0.3 + ph * 1.35;
      s.scale.set(sc, sc, 1);
      (s.material as THREE.SpriteMaterial).opacity = 0.15 * (1 - ph) * Math.min(1, ph * 7);
    }
  });
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <sprite key={i} ref={(r) => { refs.current[i] = r; }}>
          <spriteMaterial map={glowTexture()} color="#b9c4dc" transparent opacity={0} depthWrite={false} />
        </sprite>
      ))}
    </>
  );
}

interface HouseLook {
  wall: string; wallDark: string; gable: string; roof: string; ridge: string; trim: string;
  w: number; d: number; ht: number; rot: number; chimney: boolean; lit: [boolean, boolean]; hay: number;
}

const HOUSE_LOOK: HouseLook[] = [
  { wall: '#4b3a3d', wallDark: '#3a2c31', gable: '#45353a', roof: '#33262c', ridge: '#5b4a4c', trim: '#2c222a', w: 2.0, d: 1.5, ht: 1.12, rot: 0.0, chimney: true, lit: [true, true], hay: 1 },
  { wall: '#584438', wallDark: '#44342c', gable: '#4f3d33', roof: '#3a2b27', ridge: '#6a5446', trim: '#32251f', w: 1.72, d: 1.42, ht: 1.04, rot: 0.05, chimney: false, lit: [true, false], hay: 0 },
  { wall: '#40384a', wallDark: '#342d3e', gable: '#3b3345', roof: '#2c2536', ridge: '#54496a', trim: '#2a2436', w: 2.15, d: 1.58, ht: 1.18, rot: -0.04, chimney: true, lit: [true, true], hay: -1 },
  { wall: '#4f3d3a', wallDark: '#3d2f2e', gable: '#483734', roof: '#35282b', ridge: '#5e4a48', trim: '#2e2324', w: 1.82, d: 1.46, ht: 1.08, rot: 0.03, chimney: false, lit: [true, true], hay: 0 },
  { wall: '#463b47', wallDark: '#382f3a', gable: '#403641', roof: '#302738', ridge: '#584c62', trim: '#2b2432', w: 2.05, d: 1.5, ht: 1.12, rot: -0.05, chimney: false, lit: [false, true], hay: 1 },
  { wall: '#53413b', wallDark: '#41332f', gable: '#4b3b35', roof: '#382a27', ridge: '#62504a', trim: '#302523', w: 1.76, d: 1.42, ht: 1.02, rot: 0.06, chimney: false, lit: [true, true], hay: 0 },
];

function House({ pos, idx, reducedMotion }: { pos: { x: number; z: number }; idx: number; reducedMotion: boolean }) {
  const look = HOUSE_LOOK[idx % HOUSE_LOOK.length];
  const { w, d, ht } = look;
  const tex = glowTexture();
  const y0 = 0.16;
  const theta = 0.56; // roof pitch, ~32 degrees
  const rise = Math.tan(theta) * (w / 2);
  const slab = w / 2 / Math.cos(theta) + 0.06;
  const cy = d / 2 + 0.85; // courtyard wall line
  const seg = (w + 0.58) / 2; // front courtyard wall, split by the gate
  const chimX = w * 0.24;
  const chimTop = y0 + ht + rise * 0.6 + 0.42;

  return (
    <group position={[pos.x, 0, pos.z]} rotation-y={look.rot}>
      {/* plinth */}
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[w + 0.26, 0.16, d + 0.26]} />
        <meshStandardMaterial color="#2a2028" roughness={1} />
      </mesh>
      {/* mud-plaster wall */}
      <mesh position={[0, y0 + ht / 2, 0]}>
        <boxGeometry args={[w, ht, d]} />
        <meshStandardMaterial color={look.wall} roughness={0.95} />
      </mesh>

      {/* pitched roof: two slabs, a ridge cap and two gable ends */}
      <group position={[0, y0 + ht, 0]}>
        <mesh position={[-w / 4, rise / 2, 0]} rotation-z={theta}>
          <boxGeometry args={[slab, 0.075, d + 0.28]} />
          <meshStandardMaterial color={look.roof} roughness={1} />
        </mesh>
        <mesh position={[w / 4, rise / 2, 0]} rotation-z={-theta}>
          <boxGeometry args={[slab, 0.075, d + 0.28]} />
          <meshStandardMaterial color={look.roof} roughness={1} />
        </mesh>
        <mesh position={[0, rise + 0.01, 0]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.055, 0.055, d + 0.32, 8]} />
          <meshStandardMaterial color={look.ridge} roughness={1} />
        </mesh>
        <Gable w={w} rise={rise} color={look.gable} z={d / 2 + 0.004} />
        <Gable w={w} rise={rise} color={look.gable} z={-d / 2 - 0.004} />
      </group>

      {/* windows: frame, pane, sill, lintel; one house has a dark window */}
      {[-1, 1].map((side, i) => {
        const lit = look.lit[i];
        const wx = side * w * 0.26;
        return (
          <group key={i} position={[wx, y0 + ht * 0.58, d / 2 + 0.012]}>
            <mesh position={[0, 0, -0.004]}>
              <planeGeometry args={[0.42, 0.46]} />
              <meshBasicMaterial color="#1d1620" />
            </mesh>
            <mesh position={[0, 0, 0.006]}>
              <planeGeometry args={[0.30, 0.34]} />
              <meshBasicMaterial color={lit ? '#ffc466' : '#191420'} />
            </mesh>
            {lit ? (
              <sprite position={[0, 0, 0.14]} scale={[1.15, 1.15, 1]}>
                <spriteMaterial map={tex} color="#ffb347" transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} />
              </sprite>
            ) : null}
            <mesh position={[0, 0.26, 0.02]}>
              <boxGeometry args={[0.5, 0.06, 0.07]} />
              <meshStandardMaterial color={look.trim} roughness={1} />
            </mesh>
            <mesh position={[0, -0.22, 0.035]}>
              <boxGeometry args={[0.46, 0.05, 0.11]} />
              <meshStandardMaterial color={look.trim} roughness={1} />
            </mesh>
          </group>
        );
      })}

      {/* door */}
      <mesh position={[0, y0 + 0.37, d / 2 + 0.012]}>
        <planeGeometry args={[0.36, 0.66]} />
        <meshBasicMaterial color="#22181b" />
      </mesh>
      <mesh position={[0, y0 + 0.74, d / 2 + 0.02]}>
        <boxGeometry args={[0.54, 0.07, 0.08]} />
        <meshStandardMaterial color={look.trim} roughness={1} />
      </mesh>

      {/* courtyard wall with a gate gap in front of the door */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * (0.36 + seg / 2), 0.14, cy]}>
          <boxGeometry args={[seg, 0.28, 0.1]} />
          <meshStandardMaterial color={look.wallDark} roughness={1} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <mesh key={`g${side}`} position={[side * 0.4, 0.3, cy]}>
          <boxGeometry args={[0.1, 0.6, 0.12]} />
          <meshStandardMaterial color={look.wallDark} roughness={1} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <mesh key={`s${side}`} position={[side * (w / 2 + 0.65), 0.14, d / 2 + 0.42]}>
          <boxGeometry args={[0.1, 0.28, 0.86]} />
          <meshStandardMaterial color={look.wallDark} roughness={1} />
        </mesh>
      ))}

      {/* haystack beside the wall */}
      {look.hay !== 0 ? (
        <group position={[look.hay * (w / 2 + 0.72), 0, -d * 0.1]}>
          <mesh position={[0, 0.36, 0]}>
            <coneGeometry args={[0.42, 0.72, 9]} />
            <meshStandardMaterial color="#6b5637" roughness={1} flatShading />
          </mesh>
          <mesh position={[0, 0.74, 0]}>
            <coneGeometry args={[0.16, 0.22, 9]} />
            <meshStandardMaterial color="#7a6544" roughness={1} flatShading />
          </mesh>
        </group>
      ) : null}

      {/* chimney and its slow smoke */}
      {look.chimney ? (
        <>
          <mesh position={[chimX, y0 + ht + rise * 0.6 + 0.09, -d * 0.2]}>
            <boxGeometry args={[0.2, 0.62, 0.2]} />
            <meshStandardMaterial color={look.wallDark} roughness={1} />
          </mesh>
          <Smoke x={chimX} y={chimTop} z={-d * 0.2} reducedMotion={reducedMotion} />
        </>
      ) : null}
    </group>
  );
}

function Houses({ houses, reducedMotion }: { houses: { x: number; z: number }[]; reducedMotion: boolean }) {
  return (
    <group>
      {houses.map((h, i) => (
        <House key={i} pos={h} idx={i} reducedMotion={reducedMotion} />
      ))}
    </group>
  );
}

function HandPump({ pos }: { pos: [number, number, number] }) {
  const steel = '#46506a';
  return (
    <group position={pos}>
      <mesh position={[0, 0.06, 0]}>
        <boxGeometry args={[0.52, 0.12, 0.52]} />
        <meshStandardMaterial color="#2a222c" roughness={1} />
      </mesh>
      <mesh position={[0, 0.4, 0]}>
        <cylinderGeometry args={[0.055, 0.07, 0.76, 10]} />
        <meshStandardMaterial color={steel} roughness={0.55} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.82, 0]}>
        <cylinderGeometry args={[0.1, 0.08, 0.12, 10]} />
        <meshStandardMaterial color={steel} roughness={0.55} metalness={0.35} />
      </mesh>
      <mesh position={[0.2, 0.66, 0]} rotation-z={-0.35}>
        <boxGeometry args={[0.44, 0.05, 0.05]} />
        <meshStandardMaterial color={steel} roughness={0.55} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.72, 0.17]} rotation-x={0.55}>
        <boxGeometry args={[0.06, 0.28, 0.06]} />
        <meshStandardMaterial color={steel} roughness={0.55} metalness={0.35} />
      </mesh>
    </group>
  );
}

function Paths() {
  const mat = <meshStandardMaterial color="#3a2e3c" roughness={1} />;
  return (
    <group>
      {/* spine path from the hub between the fields */}
      <mesh position={[0, 0.012, -2.55]}>
        <boxGeometry args={[0.6, 0.02, 13.3]} />
        {mat}
      </mesh>
      {/* lane in front of the courtyards */}
      <mesh position={[0, 0.014, -7.05]}>
        <boxGeometry args={[24, 0.02, 0.66]} />
        <meshStandardMaterial color="#3a2e3c" roughness={1} />
      </mesh>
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

export function VillageScene({ fields, cloudPct, windKmh, meanFrost, hour, packet, houses, hub, reducedMotion, preset, onSelect, onLowFps }: SceneProps) {
  const selected = fields.find((f) => f.selected) ?? null;
  return (
    <>
      <color attach="background" args={['#060b1c']} />
      <Atmosphere hour={hour} cloudPct={cloudPct} reducedMotion={reducedMotion} />
      <pointLight position={[hub[0], 4.0, hub[2] + 0.6]} intensity={24} distance={22} decay={2} color="#ffb347" />

      <Hills />
      {TREES.map((t, i) => <Tree key={i} spec={t} />)}

      {/* ground: mottled soil with a soft moonlit pool in the middle */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]}>
        <planeGeometry args={[220, 220]} />
        <meshStandardMaterial map={groundTexture()} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.0, -1.5]}>
        <circleGeometry args={[19, 48]} />
        <meshBasicMaterial color="#2c3d78" transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>

      <Paths />
      {fields.map((f) => (
        <FieldMesh key={f.id} f={f} reducedMotion={reducedMotion} onSelect={onSelect} />
      ))}
      {selected ? <SelectedBeam field={selected} /> : null}

      <Houses houses={houses} reducedMotion={reducedMotion} />
      <HandPump pos={[4.15, 0, -7.55]} />
      <Hub hub={hub} reducedMotion={reducedMotion} packet={packet} />
      <Packet hub={hub} houses={houses} packet={packet} />
      <Mist density={0.45 + meanFrost * 0.75} speed={Math.max(0.3, windKmh)} reducedMotion={reducedMotion} />
      <Sparkles intensity={meanFrost} reducedMotion={reducedMotion} />

      <CameraRig preset={preset} />
      <FpsProbe onLow={onLowFps} />
    </>
  );
}
