import * as THREE from 'three';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import type { Level } from '../engine';
import type { Lang } from '../i18n';

export interface SceneField {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
  crop: string;
  cropHi: string;
  cropEn: string;
  farmer: string;
  stage: string;
  canopyC: number;
  water: 'tubewell' | 'canal' | 'rainfed';
  canalTurn: boolean | null;
  level: Level;
  frost: number;
  selected: boolean;
  sent: boolean;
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
  showLabels: boolean;
  lang: Lang;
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
uniform float uIrrigated;
uniform vec3 uCropColor;
varying vec2 vUv;
varying vec3 vNormalW;
varying float vTop;
${NOISE}
void main(){
  // Furrowed agricultural earth bed
  float furrows = smoothstep(0.25, 0.75, abs(sin(vUv.x * 3.14159265 * 10.0)));
  vec3 soilDark = vec3(0.095, 0.075, 0.095);
  vec3 soilWarm = mix(vec3(0.16, 0.125, 0.115), uCropColor * 0.34, 0.42);
  vec3 base = mix(soilDark, soilWarm, furrows);

  // If irrigated advisory was dispatched, soil between furrows catches cool moonlight shimmer
  if (uIrrigated > 0.5) {
    float waterPool = (1.0 - furrows) * smoothstep(0.05, 0.18, min(vUv.x, 1.0 - vUv.x));
    base = mix(base, vec3(0.16, 0.28, 0.42), waterPool * 0.65);
  }

  vec2 edge = min(vUv, 1.0 - vUv);
  float edgeDist = min(edge.x, edge.y);
  float inside = smoothstep(0.0, 0.04, edgeDist);
  base = mix(vec3(0.08, 0.065, 0.085), base, inside);

  float topMask = smoothstep(0.5, 0.9, vTop);

  // Rime frost crystals creeping inward from the field borders
  vec2 p = vUv * vec2(14.0, 10.0);
  float n = fbm(p) * 0.62 + fbm(p * 2.7 + 3.7) * 0.38;
  float edgeBias = (1.0 - smoothstep(0.0, 0.34, edgeDist)) * 0.65;
  float cov = uFrost * 1.08 - 0.12 + edgeBias * uFrost;
  float fm = smoothstep(n - 0.08, n + 0.08, cov) * topMask;
  float crystal = pow(max(0.0, noise(vUv * 120.0 + vec2(uTime * 0.28, 0.0))), 8.0) * fm;
  float needles = smoothstep(0.62, 0.80, noise(vec2(vUv.x * 76.0, vUv.y * 14.0) + 4.2)) * fm;
  vec3 ice = vec3(0.84, 0.935, 1.0);

  float ld = max(dot(normalize(vNormalW), normalize(vec3(-0.35, 0.82, -0.45))), 0.0);
  float shade = 0.58 + 0.52 * ld;
  vec3 col = mix(base, ice * 0.78, clamp(fm * 0.78 + needles * 0.28, 0.0, 0.85)) * shade;
  col += ice * crystal * (0.4 + 1.4 * uFrost);

  // Status rim (crimson = RED, gold = AMBER, emerald = GREEN) — crisp along top field perimeter
  float rim = smoothstep(0.456, 0.494, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5))) * topMask;
  vec3 lc = uLevel > 1.5
    ? vec3(0.957, 0.247, 0.369)
    : (uLevel > 0.5 ? vec3(0.984, 0.749, 0.141) : vec3(0.063, 0.725, 0.506));
  float pulse = uLevel > 0.5 ? 0.78 + 0.22 * sin(uTime * 2.5) : 0.55;
  col += lc * rim * pulse * (uLevel > 0.5 ? 1.55 : 0.52);

  // Selection / hover crisp highlight
  float outl = smoothstep(0.484, 0.5, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5))) * topMask;
  col += vec3(0.88, 0.95, 1.0) * outl * (uSelected * 1.05 + uHover * 0.50);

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
uniform float uNight;
uniform float uWarmEast;
uniform float uWarmWest;
uniform vec3 uMoonDir;
varying vec3 vDir;
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  float dayMix = 1.0 - uNight;
  vec3 zenith = mix(vec3(0.014, 0.025, 0.072), vec3(0.11, 0.19, 0.39), dayMix);
  vec3 horizon = mix(vec3(0.048, 0.082, 0.185), vec3(0.44, 0.45, 0.58), dayMix);
  vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.52, h));

  // Cool atmospheric glow around moon
  float m = max(dot(normalize(vDir), normalize(uMoonDir)), 0.0);
  col += vec3(0.11, 0.17, 0.34) * pow(m, 14.0) * (0.25 + 0.75 * uNight);
  col += vec3(0.05, 0.09, 0.19) * pow(m, 3.0) * uNight * 0.38;

  // Sunset / sunrise atmospheric horizon bands
  float east = smoothstep(-0.05, 0.80, vDir.x);
  float west = smoothstep(-0.05, 0.80, -vDir.x);
  float low = 1.0 - smoothstep(0.0, 0.42, h);
  col = mix(col, vec3(0.98, 0.58, 0.30), clamp(uWarmEast * east * low, 0.0, 1.0));
  col = mix(col, vec3(0.76, 0.34, 0.22), clamp(uWarmWest * west * low, 0.0, 1.0));
  col += vec3(0.32, 0.15, 0.06) * uWarmEast * east * pow(low, 3.0);
  col += vec3(0.24, 0.10, 0.05) * uWarmWest * west * pow(low, 3.0);

  // Subtle winter horizon airglow
  col += vec3(0.04, 0.075, 0.15) * exp(-abs(h) * 14.0) * uNight;
  gl_FragColor = vec4(col, 1.0);
}
`;

const WATER_VS = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const WATER_FS = /* glsl */ `
uniform float uTime;
uniform float uNight;
varying vec2 vUv;
${NOISE}
void main(){
  float flow = noise(vec2(vUv.x * 5.0, vUv.y * 28.0 - uTime * 0.42));
  float ripple = smoothstep(0.42, 0.88, flow);
  vec3 deep = mix(vec3(0.05, 0.12, 0.24), vec3(0.14, 0.27, 0.44), 1.0 - uNight);
  vec3 spec = vec3(0.68, 0.84, 1.0) * pow(ripple, 2.5) * 0.55;
  float edge = smoothstep(0.0, 0.15, vUv.x) * smoothstep(0.0, 0.15, 1.0 - vUv.x);
  vec3 col = mix(deep * 0.65, deep + spec, edge);
  gl_FragColor = vec4(col, 0.94);
}
`;

const MIST_VS = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
  float a = smoothstep(0.45, 0.85, n) * 0.20 * uDensity;
  vec2 e = smoothstep(vec2(0.0), vec2(0.15), vUv) * smoothstep(vec2(0.0), vec2(0.15), 1.0 - vUv);
  a *= e.x * e.y;
  gl_FragColor = vec4(vec3(0.58, 0.76, 0.96), a);
}
`;

/* ------------------------------ procedural textures ------------------------------ */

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
  g.fillStyle = '#e8effb'; g.fillRect(0, 0, 512, 256);
  let s = 7731;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 18; i++) {
    const x = 70 + rnd() * 372, y = 40 + rnd() * 172, r = 14 + rnd() * 40;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(145,160,188,0.52)');
    gr.addColorStop(1, 'rgba(145,160,188,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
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
  g.fillStyle = '#14192b'; g.fillRect(0, 0, 256, 256);
  let s = 4242;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 520; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = 3 + rnd() * 22;
    const dark = rnd() > 0.45;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, dark ? 'rgba(8,11,22,0.42)' : 'rgba(34,42,66,0.28)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  _ground = new THREE.CanvasTexture(c);
  _ground.wrapS = _ground.wrapT = THREE.RepeatWrapping;
  _ground.repeat.set(9, 9);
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

const SKY_KEYS: [number, number, number, number, number][] = [
  [0, 0.50, 0.0, 0.92, 0.22],  // 18:00 dusk
  [1, 0.80, 0.0, 0.46, 0.56],
  [2, 0.92, 0.0, 0.14, 0.76],
  [3, 1.00, 0.0, 0.03, 0.86],  // 21:00 deep night
  [10, 1.00, 0.0, 0.0, 0.86],  // 04:00
  [11, 0.95, 0.07, 0.0, 0.78], // 05:00 dawn blush
  [12, 0.84, 0.34, 0.0, 0.42],
  [13, 0.68, 0.74, 0.0, 0.10],
  [14, 0.46, 1.00, 0.0, 0.00], // 08:00 sunrise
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

  const p = Math.max(0, Math.min(1, h / 13));
  const az = ((72 - 144 * p) * Math.PI) / 180;
  const el = ((5 + 6.2 * Math.sin(Math.PI * p)) * Math.PI) / 180;
  const R = 96;
  const moon: [number, number, number] = [R * Math.cos(el) * Math.sin(az), R * Math.sin(el) + 2, -R * Math.cos(el) * Math.cos(az)];
  const moonVis = smooth(0.06, 0.15, p) * (1 - smooth(0.86, 0.96, p));

  return { night: lerp(a[1], b[1]), warmEast: lerp(a[2], b[2]), warmWest: lerp(a[3], b[3]), starFade: lerp(a[4], b[4]), moonVis, moon };
}

const CAM_POS = new THREE.Vector3(0, 11.5, 24);
const AMB_NIGHT = new THREE.Color('#6a7bb5');
const AMB_DAY = new THREE.Color('#c8b0c0');
const FOG_NIGHT = new THREE.Color('#070d1e');
const FOG_DAY = new THREE.Color('#27324e');

function makeStars(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = 1050;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  let s = 987654321;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < n; i++) {
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(0.05 + rnd() * 0.84);
    const r = 142;
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.cos(phi);
    pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    const tint = rnd();
    const b = 0.55 + rnd() * 0.45;
    col[i * 3] = (tint > 0.7 ? 1.0 : 0.82) * b;
    col[i * 3 + 1] = (tint > 0.7 ? 0.93 : 0.91) * b;
    col[i * 3 + 2] = (tint > 0.7 ? 0.84 : 1.0) * b;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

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

  const scene = useThree((s) => s.scene);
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
    if (haloBig.current) (haloBig.current.material as THREE.SpriteMaterial).opacity = 0.36 * c.moonVis;
    if (haloTight.current) (haloTight.current.material as THREE.SpriteMaterial).opacity = 0.52 * c.moonVis;

    if (moonLight.current) {
      moonLight.current.position.copy(c.moon);
      moonLight.current.intensity = (0.24 + 2.8 * c.night) * c.moonVis;
    }
    const dayMix = 1 - c.night;
    if (ambient.current) {
      ambient.current.intensity = 0.9 + 0.85 * dayMix;
      ambient.current.color.copy(AMB_NIGHT).lerp(AMB_DAY, dayMix);
    }
    if (scene.fog && scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(FOG_NIGHT).lerp(FOG_DAY, dayMix * 0.7);
    }
    if (eastLight.current) eastLight.current.intensity = c.warmEast * 2.7;
    if (westLight.current) westLight.current.intensity = c.warmWest * 1.9;

    if (starsGroup.current) starsGroup.current.quaternion.setFromAxisAngle(pole, (-hour * Math.PI) / 12);
    if (starsMat.current) {
      starsMat.current.opacity = (0.10 + 0.9 * (1 - cloudPct / 100)) * c.starFade * (0.35 + 0.65 * c.night);
    }
  });

  const initial = useMemo(() => skyForHour(hour), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <ambientLight ref={ambient} intensity={0.8 + 0.95 * (1 - initial.night)} color="#6a7bb5" />
      <directionalLight ref={moonLight} position={initial.moon} intensity={2.7 * initial.moonVis} color="#c2d8ff" />
      <directionalLight ref={eastLight} position={[75, 10, -35]} intensity={initial.warmEast * 2.7} color="#ffb27a" />
      <directionalLight ref={westLight} position={[-75, 8, -35]} intensity={initial.warmWest * 1.9} color="#ff9560" />

      <mesh>
        <sphereGeometry args={[170, 36, 24]} />
        <shaderMaterial vertexShader={SKY_VS} fragmentShader={SKY_FS} uniforms={u} side={THREE.BackSide} depthWrite={false} />
      </mesh>

      <group ref={starsGroup}>
        <points geometry={starGeo}>
          <pointsMaterial
            ref={starsMat}
            map={glowTexture()}
            vertexColors
            size={3.0}
            sizeAttenuation
            transparent
            opacity={0.82}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      </group>

      <group ref={moonGroup} position={initial.moon}>
        <mesh>
          <sphereGeometry args={[3.4, 40, 28]} />
          <meshBasicMaterial map={moonTexture()} color="#f5f9ff" />
        </mesh>
        <sprite ref={haloBig} scale={[36, 36, 1]}>
          <spriteMaterial map={glowTexture()} color="#9fc4ff" transparent opacity={0.36} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
        <sprite ref={haloTight} scale={[11.5, 11.5, 1]}>
          <spriteMaterial map={glowTexture()} color="#e4eeff" transparent opacity={0.52} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      </group>
    </>
  );
}

/* ------------------------------ instanced 3D crops ------------------------------ */

interface PlantSlot {
  lx: number;
  lz: number;
  scale: number;
  rotY: number;
  phase: number;
}

const CROP_PALETTE: Record<string, { stem: string; crown: string; height: number; sway: number }> = {
  mustard: { stem: '#4d7c4f', crown: '#f2ce3c', height: 0.68, sway: 0.14 },
  wheat: { stem: '#3d9970', crown: '#59b885', height: 0.36, sway: 0.08 },
  potato: { stem: '#2f6847', crown: '#4c9466', height: 0.28, sway: 0.04 },
  gram: { stem: '#5b7a47', crown: '#89a85b', height: 0.34, sway: 0.07 },
};

const ICE_COLOR = new THREE.Color('#dff2ff');

function CropInstances({
  f,
  windKmh,
  reducedMotion,
}: {
  f: SceneField;
  windKmh: number;
  reducedMotion: boolean;
}) {
  const specs = useMemo<PlantSlot[]>(() => {
    const cols = f.crop === 'wheat' ? 8 : 7;
    const rows = f.crop === 'wheat' ? 6 : 5;
    const slots: PlantSlot[] = [];
    let seed = f.id.split('').reduce((a, ch) => a * 31 + ch.charCodeAt(0), 17);
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const usableW = f.w - 0.56;
    const usableD = f.d - 0.48;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const lx = -usableW / 2 + ((c + 0.5) / cols) * usableW + (rnd() - 0.5) * 0.09;
        const lz = -usableD / 2 + ((r + 0.5) / rows) * usableD + (rnd() - 0.5) * 0.08;
        slots.push({
          lx,
          lz,
          scale: 0.82 + rnd() * 0.36,
          rotY: rnd() * Math.PI * 2,
          phase: rnd() * Math.PI * 2,
        });
      }
    }
    return slots;
  }, [f.id, f.w, f.d, f.crop]);

  const stemRef = useRef<THREE.InstancedMesh>(null);
  const crownRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const pal = CROP_PALETTE[f.crop] ?? CROP_PALETTE.wheat;

  const stemColor = useMemo(() => {
    const c = new THREE.Color(pal.stem);
    return c.lerp(ICE_COLOR, f.frost * 0.58);
  }, [pal.stem, f.frost]);

  const crownColor = useMemo(() => {
    const c = new THREE.Color(pal.crown);
    return c.lerp(ICE_COLOR, f.frost * 0.68);
  }, [pal.crown, f.frost]);

  useFrame((state) => {
    const sm = stemRef.current;
    const cm = crownRef.current;
    if (!sm || !cm) return;
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    const windAmp = pal.sway * Math.min(1.5, 0.25 + windKmh / 10);
    const windFreq = 1.4 + windKmh * 0.14;

    for (let i = 0; i < specs.length; i++) {
      const p = specs[i];
      const sway = Math.sin(t * windFreq + p.phase + p.lx * 0.8) * windAmp;
      const h = pal.height * p.scale;

      // Stalk / tuft
      dummy.position.set(f.x + p.lx, 0.18 + h * 0.45, f.z + p.lz);
      dummy.rotation.set(sway * 0.5, p.rotY, sway);
      if (f.crop === 'mustard') {
        dummy.scale.set(0.7, h, 0.7);
      } else if (f.crop === 'potato') {
        dummy.scale.set(1.25 * p.scale, h * 0.8, 1.25 * p.scale);
      } else {
        dummy.scale.set(0.95 * p.scale, h, 0.95 * p.scale);
      }
      dummy.updateMatrix();
      sm.setMatrixAt(i, dummy.matrix);

      // Blossom / foliage crown
      dummy.position.set(f.x + p.lx + sway * h * 0.35, 0.18 + h * (f.crop === 'mustard' ? 0.92 : 0.65), f.z + p.lz);
      dummy.rotation.set(sway * 0.7, p.rotY, sway * 1.1);
      if (f.crop === 'mustard') {
        dummy.scale.set(0.14 * p.scale, 0.14 * p.scale, 0.14 * p.scale);
      } else if (f.crop === 'potato') {
        dummy.scale.set(0.22 * p.scale, 0.13 * p.scale, 0.22 * p.scale);
      } else if (f.crop === 'gram') {
        dummy.scale.set(0.17 * p.scale, 0.16 * p.scale, 0.17 * p.scale);
      } else {
        dummy.scale.set(0.11 * p.scale, 0.22 * p.scale, 0.11 * p.scale);
      }
      dummy.updateMatrix();
      cm.setMatrixAt(i, dummy.matrix);
    }
    sm.instanceMatrix.needsUpdate = true;
    cm.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={stemRef} args={[undefined, undefined, specs.length]} frustumCulled={false} raycast={() => null}>
        {f.crop === 'mustard' ? (
          <cylinderGeometry args={[0.024, 0.04, 1, 5]} />
        ) : f.crop === 'potato' ? (
          <dodecahedronGeometry args={[0.14, 0]} />
        ) : (
          <coneGeometry args={[0.09, 1, 5]} />
        )}
        <meshStandardMaterial color={stemColor} roughness={0.85} flatShading />
      </instancedMesh>
      <instancedMesh ref={crownRef} args={[undefined, undefined, specs.length]} frustumCulled={false} raycast={() => null}>
        {f.crop === 'mustard' ? (
          <icosahedronGeometry args={[1, 0]} />
        ) : (
          <dodecahedronGeometry args={[1, 0]} />
        )}
        <meshStandardMaterial
          color={crownColor}
          roughness={0.7}
          emissive={f.crop === 'mustard' && f.frost < 0.4 ? '#4d3b08' : '#000000'}
          emissiveIntensity={0.35}
          flatShading
        />
      </instancedMesh>
    </>
  );
}

/* ------------------------------ field mesh + bunds ------------------------------ */

function FieldMesh({
  f,
  windKmh,
  reducedMotion,
  showPin,
  lang,
  onSelect,
}: {
  f: SceneField;
  windKmh: number;
  reducedMotion: boolean;
  showPin: boolean;
  lang: Lang;
  onSelect: (id: string | null) => void;
}) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const [hover, setHover] = useState(false);
  const uniforms = useMemo(
    () => ({
      uFrost: { value: 0 },
      uLevel: { value: 0 },
      uTime: { value: 0 },
      uHover: { value: 0 },
      uSelected: { value: 0 },
      uIrrigated: { value: 0 },
      uCropColor: { value: new THREE.Color(f.color) },
    }),
    [f.color],
  );

  useFrame((state) => {
    const m = mat.current;
    if (!m) return;
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    m.uniforms.uTime.value = t;
    m.uniforms.uFrost.value = f.frost;
    m.uniforms.uLevel.value = f.level === 'RED' ? 2 : f.level === 'AMBER' ? 1 : 0;
    m.uniforms.uSelected.value = f.selected ? 1 : 0;
    m.uniforms.uHover.value = hover ? 1 : 0;
    m.uniforms.uIrrigated.value = f.sent && (f.water === 'tubewell' || (f.water === 'canal' && f.canalTurn)) ? 1 : 0;
  });

  const pinVisible = hover || f.selected || showPin;
  const cropLabel = lang === 'hi' ? f.cropHi : f.cropEn;
  const lvlClass = f.level === 'RED' ? 'pin-red' : f.level === 'AMBER' ? 'pin-amber' : 'pin-green';

  return (
    <group>
      {/* Raised earth bund perimeter (मेड़) */}
      <mesh position={[f.x, 0.05, f.z]} raycast={() => null}>
        <boxGeometry args={[f.w + 0.18, 0.10, f.d + 0.18]} />
        <meshStandardMaterial color="#1d1824" roughness={1} />
      </mesh>

      {/* Raised soil furrow ridges specifically on Potato plots */}
      {f.crop === 'potato' ? (
        <group position={[f.x, 0.21, f.z]}>
          {[-0.78, 0, 0.78].map((dz, idx) => (
            <mesh key={idx} position={[0, 0, dz]} raycast={() => null}>
              <boxGeometry args={[f.w - 0.32, 0.10, 0.36]} />
              <meshStandardMaterial color="#271d23" roughness={1} />
            </mesh>
          ))}
        </group>
      ) : null}

      {/* Main interactive field bed */}
      <mesh
        position={[f.x, 0.11, f.z]}
        onClick={(e) => { e.stopPropagation(); onSelect(f.id); }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = 'auto'; }}
      >
        <boxGeometry args={[f.w, 0.16, f.d]} />
        <shaderMaterial ref={mat} vertexShader={FIELD_VS} fragmentShader={FIELD_FS} uniforms={uniforms} />
      </mesh>

      {/* Real 3D instanced crops */}
      <CropInstances f={f} windKmh={windKmh} reducedMotion={reducedMotion} />

      {/* Warm protective bund smoke when advisory has been dispatched */}
      {f.sent ? (
        <Smoke x={f.x - f.w * 0.42} y={0.28} z={f.z + f.d * 0.42} reducedMotion={reducedMotion} warm />
      ) : null}

      {/* Floating spatial field pin */}
      {pinVisible ? (
        <Html position={[f.x, 1.15, f.z]} center style={{ pointerEvents: 'none' }} zIndexRange={[5, 0]}>
          <div className={`scene-pin ${lvlClass} ${f.selected ? 'is-sel' : ''}`}>
            <span className="scene-pin-dot" />
            <span className="scene-pin-crop">{cropLabel}</span>
            <span className="scene-pin-temp">{f.canopyC.toFixed(1)}°</span>
          </div>
        </Html>
      ) : null}
    </group>
  );
}

/** Light column + ground reticle over the selected field. */
function SelectedBeam({ field }: { field: SceneField }) {
  const ring = useRef<THREE.Mesh>(null);
  const beam = useRef<THREE.Mesh>(null);
  const ringColor = field.level === 'RED' ? '#F43F5E' : field.level === 'AMBER' ? '#FBBF24' : '#34D399';
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (ring.current) {
      const s = 1 + 0.035 * Math.sin(t * 3.2);
      ring.current.scale.set(s, s, 1);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.58 + 0.28 * Math.sin(t * 3.2);
    }
    if (beam.current) (beam.current.material as THREE.MeshBasicMaterial).opacity = 0.075 + 0.025 * Math.sin(t * 2.0);
  });
  return (
    <group position={[field.x, 0, field.z]}>
      <mesh ref={beam} position={[0, 3.6, 0]}>
        <cylinderGeometry args={[0.14, field.w * 0.44, 7.2, 28, 1, true]} />
        <meshBasicMaterial color={ringColor} transparent opacity={0.08} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.24, 0]}>
        <ringGeometry args={[field.w * 0.56, field.w * 0.59, 64]} />
        <meshBasicMaterial color={ringColor} transparent opacity={0.72} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

/* ------------------------------ canal & pump huts ------------------------------ */

function Canal({ hour, reducedMotion }: { hour: number; reducedMotion: boolean }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uNight: { value: 1 } }), []);
  useFrame((state) => {
    if (!mat.current) return;
    mat.current.uniforms.uTime.value = reducedMotion ? 0 : state.clock.elapsedTime;
    mat.current.uniforms.uNight.value = skyForHour(hour).night;
  });
  return (
    <group position={[-12.2, 0, -1.6]}>
      {/* Canal embankments */}
      <mesh position={[-0.78, 0.08, 0]}>
        <boxGeometry args={[0.36, 0.18, 22]} />
        <meshStandardMaterial color="#1f2233" roughness={1} />
      </mesh>
      <mesh position={[0.78, 0.08, 0]}>
        <boxGeometry args={[0.36, 0.18, 22]} />
        <meshStandardMaterial color="#1f2233" roughness={1} />
      </mesh>
      {/* Animated moonlight water stream */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.04, 0]}>
        <planeGeometry args={[1.25, 22]} />
        <shaderMaterial ref={mat} vertexShader={WATER_VS} fragmentShader={WATER_FS} uniforms={uniforms} transparent />
      </mesh>
    </group>
  );
}

function PumpHut({ pos }: { pos: [number, number, number] }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.25, 0]}>
        <boxGeometry args={[0.65, 0.5, 0.65]} />
        <meshStandardMaterial color="#3c3549" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.53, 0]}>
        <boxGeometry args={[0.74, 0.07, 0.74]} />
        <meshStandardMaterial color="#252031" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.42, 0.34]}>
        <sphereGeometry args={[0.045, 8, 8]} />
        <meshBasicMaterial color="#34d399" />
      </mesh>
    </group>
  );
}

/* ------------------------------ the village ------------------------------ */

function Hills() {
  const ridges: [number, number, number, number, number][] = [
    [-70, -64, 24, 9.5, 0.4],
    [-42, -59, 20, 7.2, 1.1],
    [-14, -62, 22, 8.4, 2.0],
    [16, -60, 21, 7.6, 0.8],
    [46, -58, 22, 8.0, 1.7],
    [74, -65, 26, 9.8, 2.4],
  ];
  return (
    <group>
      {ridges.map(([x, z, r, h, rot], i) => (
        <mesh key={i} position={[x, h * 0.35 - 1.5, z]} rotation-y={rot} scale={[1.8, 1, 0.9]}>
          <coneGeometry args={[r, h, 7]} />
          <meshStandardMaterial color="#0b132b" roughness={1} flatShading />
        </mesh>
      ))}
    </group>
  );
}

const TREES: [number, number, number, boolean, number][] = [
  [-14.8, -6.2, 1.05, false, 0], [-15.9, 1.2, 0.95, true, 1], [-14.2, 6.6, 1.2, false, 0], [14.8, -6.0, 1.0, true, 0],
  [16.0, 0.4, 1.15, false, 0], [14.0, 6.0, 0.95, true, 1], [-9.2, -11.4, 0.9, true, 0], [8.8, -11.6, 1.05, false, 0],
  [12.4, -12.2, 0.85, true, 1], [-13.0, -11.8, 1.1, false, 0], [5.0, -12.6, 0.8, true, 0], [-4.8, -12.8, 0.95, false, 0],
  [-18.8, -1.5, 1.1, true, 0], [18.2, -2.8, 1.05, false, 0],
];

function Tree({ spec }: { spec: [number, number, number, boolean, number] }) {
  const [x, z, s, round, tint] = spec;
  const c1 = round ? (tint > 0.5 ? '#263e4a' : '#203844') : '#1c3343';
  const c2 = round ? '#335260' : '#2d4e61';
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

function Smoke({ x, y, z, reducedMotion, warm = false }: { x: number; y: number; z: number; reducedMotion: boolean; warm?: boolean }) {
  const refs = useRef<(THREE.Sprite | null)[]>([]);
  const seed = useRef(0.5 + (x * 0.37 + z * 0.21) % 1);
  useFrame((state) => {
    const t = reducedMotion ? 2.0 : state.clock.elapsedTime + seed.current * 5;
    for (let i = 0; i < 5; i++) {
      const s = refs.current[i];
      if (!s) continue;
      const ph = (t * 0.22 + i / 5) % 1;
      s.position.set(x + ph * 0.55 + Math.sin(ph * 5.0 + i) * 0.24 * ph, y + ph * 2.2, z + Math.cos(ph * 3.0 + i) * 0.12);
      const sc = 0.28 + ph * 1.25;
      s.scale.set(sc, sc, 1);
      (s.material as THREE.SpriteMaterial).opacity = (warm ? 0.22 : 0.14) * (1 - ph) * Math.min(1, ph * 7);
    }
  });
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <sprite key={i} ref={(r) => { refs.current[i] = r; }}>
          <spriteMaterial map={glowTexture()} color={warm ? '#ffd399' : '#b9c4dc'} transparent opacity={0} depthWrite={false} />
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

function House({ pos, idx, alerted, reducedMotion }: { pos: { x: number; z: number }; idx: number; alerted: boolean; reducedMotion: boolean }) {
  const look = HOUSE_LOOK[idx % HOUSE_LOOK.length];
  const { w, d, ht } = look;
  const tex = glowTexture();
  const y0 = 0.16;
  const theta = 0.56;
  const rise = Math.tan(theta) * (w / 2);
  const slab = w / 2 / Math.cos(theta) + 0.06;
  const cy = d / 2 + 0.85;
  const seg = (w + 0.58) / 2;
  const chimX = w * 0.24;
  const chimTop = y0 + ht + rise * 0.6 + 0.42;

  return (
    <group position={[pos.x, 0, pos.z]} rotation-y={look.rot}>
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[w + 0.26, 0.16, d + 0.26]} />
        <meshStandardMaterial color="#2a2028" roughness={1} />
      </mesh>
      <mesh position={[0, y0 + ht / 2, 0]}>
        <boxGeometry args={[w, ht, d]} />
        <meshStandardMaterial color={look.wall} roughness={0.95} />
      </mesh>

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

      {[-1, 1].map((side, i) => {
        const lit = look.lit[i] || alerted;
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
              <sprite position={[0, 0, 0.14]} scale={[alerted ? 1.5 : 1.15, alerted ? 1.5 : 1.15, 1]}>
                <spriteMaterial map={tex} color="#ffb347" transparent opacity={alerted ? 0.65 : 0.45} depthWrite={false} blending={THREE.AdditiveBlending} />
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

      {/* Warm porch diya beacon when farmer receives advisory */}
      {alerted ? (
        <sprite position={[0, 0.65, d / 2 + 0.55]} scale={[1.8, 1.8, 1]}>
          <spriteMaterial map={tex} color="#ffb347" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      ) : null}

      <mesh position={[0, y0 + 0.37, d / 2 + 0.012]}>
        <planeGeometry args={[0.36, 0.66]} />
        <meshBasicMaterial color="#22181b" />
      </mesh>
      <mesh position={[0, y0 + 0.74, d / 2 + 0.02]}>
        <boxGeometry args={[0.54, 0.07, 0.08]} />
        <meshStandardMaterial color={look.trim} roughness={1} />
      </mesh>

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

function Houses({ houses, alertedHouses, reducedMotion }: { houses: { x: number; z: number }[]; alertedHouses: Set<number>; reducedMotion: boolean }) {
  return (
    <group>
      {houses.map((h, i) => (
        <House key={i} pos={h} idx={i} alerted={alertedHouses.has(i)} reducedMotion={reducedMotion} />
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
  return (
    <group>
      <mesh position={[0, 0.012, -2.55]}>
        <boxGeometry args={[0.68, 0.02, 13.6]} />
        <meshStandardMaterial color="#2b2736" roughness={1} />
      </mesh>
      <mesh position={[0, 0.014, -7.05]}>
        <boxGeometry args={[24.5, 0.02, 0.72]} />
        <meshStandardMaterial color="#2b2736" roughness={1} />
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
        <meshStandardMaterial color="#24223a" roughness={1} />
      </mesh>
      <mesh position={[0, 1.9, 0]}>
        <boxGeometry args={[0.95, 3.0, 0.95]} />
        <meshStandardMaterial color="#2b385e" roughness={0.9} />
      </mesh>
      <mesh position={[0, 3.48, 0]} rotation-y={Math.PI / 4}>
        <coneGeometry args={[0.95, 0.55, 4]} />
        <meshStandardMaterial color="#1f2847" roughness={0.9} />
      </mesh>
      <mesh position={[0, 3.95, 0]}>
        <sphereGeometry args={[0.2, 16, 12]} />
        <meshBasicMaterial color="#ffd88a" />
      </mesh>
      <sprite position={[0, 3.95, 0.1]} scale={[3.8, 3.8, 1]}>
        <spriteMaterial map={tex} color="#ffb347" transparent opacity={0.78} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
      <mesh ref={ring} position={[0, 3.95, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.8, 0.026, 8, 48]} />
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
    const s = 1 + t * 9.5;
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

const TRAIL = 8;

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
      const tt = t - (i + 1) * 0.032;
      if (t >= 0 && t < 1.05 && tt > 0) {
        sp.visible = true;
        sp.position.copy(quad(a, m, b, tt));
        const k = 1 - (i + 1) / (TRAIL + 1);
        sp.scale.set(0.2 + 1.1 * k, 0.2 + 1.1 * k, 1);
        (sp.material as THREE.SpriteMaterial).opacity = 0.58 * k;
      } else sp.visible = false;
    }

    if (start.current < 0 || t > 2.6) { el.visible = false; ar.visible = false; if (t > 2.6) start.current = -1; return; }
    if (t < 1) { el.visible = true; el.position.copy(quad(a, m, b, Math.max(0, t))); }
    else el.visible = false;
    if (t >= 1) {
      const k = (t - 1) / 1.6;
      ar.visible = k < 1;
      ar.position.copy(b);
      const s = 1.2 + k * 2.9;
      ar.scale.set(s, s, 1);
      (ar.material as THREE.SpriteMaterial).opacity = 0.88 * (1 - k);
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
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.52, 0.5]} renderOrder={2} raycast={() => null}>
      <planeGeometry args={[74, 50]} />
      <shaderMaterial ref={mat} vertexShader={MIST_VS} fragmentShader={MIST_FS} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

function Sparkles({ intensity, reducedMotion }: { intensity: number; reducedMotion: boolean }) {
  const N = 260;
  const { geo, seed } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const sd = new Float32Array(N);
    let s = 424242;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rnd() - 0.5) * 28;
      pos[i * 3 + 1] = 0.25 + rnd() * 3.8;
      pos[i * 3 + 2] = -11 + rnd() * 19;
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
    if (mat.current) mat.current.opacity = 0.12 + 0.58 * intensity;
  });
  return (
    <points ref={ref} geometry={geo} renderOrder={3} raycast={() => null}>
      <pointsMaterial ref={mat} map={glowTexture()} color="#d9f1ff" size={0.44} sizeAttenuation transparent opacity={0.32} depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

/* ------------------------------ camera ------------------------------ */

const CAM_PRESETS: { pos: [number, number, number]; target: [number, number, number] }[] = [
  { pos: [0, 9.0, 16.5], target: [0, 0.2, -1.8] },
  { pos: [11.2, 2.4, 9.6], target: [0, 0.6, -2.0] },
  { pos: [-3.4, 4.2, 11.4], target: [0, 0.4, 0.5] },
];

function CameraRig({ preset, selected }: { preset: number; selected: SceneField | null }) {
  const controls = useThree((s) => s.controls) as unknown as {
    object: THREE.PerspectiveCamera;
    target: THREE.Vector3;
    update: () => void;
    addEventListener: (ev: string, fn: () => void) => void;
    removeEventListener: (ev: string, fn: () => void) => void;
  } | null;
  const size = useThree((s) => s.size);
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; at: number } | null>(null);
  const lastKey = useRef('');

  useEffect(() => {
    if (!controls) return;
    const cancel = () => { goal.current = null; };
    controls.addEventListener('start', cancel);
    return () => { controls.removeEventListener('start', cancel); };
  }, [controls]);

  useEffect(() => {
    if (!controls) return;
    const aspect = size.width / Math.max(1, size.height);
    const pull = aspect < 1.3 ? Math.min(1.95, 1.3 / aspect) : 1;
    const selKey = selected ? `${selected.id}` : 'none';
    const key = `${preset}|${selKey}|${Math.round(aspect * 100)}`;
    if (key === lastKey.current) return;
    lastKey.current = key;

    if (selected && aspect >= 1.15) {
      // Frame the selected plot cleanly left-of-center so the right inspector never covers it
      goal.current = {
        pos: new THREE.Vector3(selected.x + 2.4, 6.4, selected.z + 11.4),
        target: new THREE.Vector3(selected.x + 1.8, 0.5, selected.z - 0.5),
        at: performance.now(),
      };
      return;
    }

    const p = CAM_PRESETS[(preset - 1) % CAM_PRESETS.length];
    goal.current = {
      pos: new THREE.Vector3(p.pos[0] * pull, p.pos[1] * (1 + (pull - 1) * 0.4), p.pos[2] * pull),
      target: new THREE.Vector3(...p.target),
      at: performance.now(),
    };
  }, [preset, selected, controls, size.width, size.height]);

  useFrame(() => {
    if (!controls) return;
    const g = goal.current;
    if (g) {
      controls.object.position.lerp(g.pos, 0.08);
      controls.target.lerp(g.target, 0.08);
      controls.update();
      if (controls.object.position.distanceTo(g.pos) < 0.05 || performance.now() - g.at > 2200) goal.current = null;
    }
  });

  return (
    <OrbitControls
      makeDefault
      target={[0, 0.2, -1.8]}
      enablePan={false}
      enableDamping
      dampingFactor={0.08}
      minDistance={5.5}
      maxDistance={48}
      minPolarAngle={0.25}
      maxPolarAngle={1.45}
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

export function VillageScene({
  fields,
  cloudPct,
  windKmh,
  meanFrost,
  hour,
  packet,
  houses,
  hub,
  reducedMotion,
  preset,
  showLabels,
  lang,
  onSelect,
  onLowFps,
}: SceneProps) {
  const selected = fields.find((f) => f.selected) ?? null;

  // Show at most one representative spatial pin per crop when Plot tags are on, spaced apart so labels never collide
  const representativeIds = useMemo(() => {
    if (!showLabels) return new Set<string>();
    const seenCrops = new Set<string>();
    const chosen: SceneField[] = [];
    for (const f of fields) {
      if (seenCrops.has(f.crop)) continue;
      const tooClose = chosen.some((c) => Math.hypot(c.x - f.x, c.z - f.z) < 6.0);
      if (!tooClose) {
        seenCrops.add(f.crop);
        chosen.push(f);
      }
    }
    for (const f of fields) {
      if (!seenCrops.has(f.crop)) {
        seenCrops.add(f.crop);
        chosen.push(f);
      }
    }
    return new Set(chosen.map((c) => c.id));
  }, [fields, showLabels]);

  const alertedHouses = useMemo(() => {
    const s = new Set<number>();
    if (packet) s.add(packet.house);
    return s;
  }, [packet]);

  return (
    <>
      <color attach="background" args={['#060b1c']} />
      <fogExp2 attach="fog" args={['#070d1e', 0.011]} />
      <Atmosphere hour={hour} cloudPct={cloudPct} reducedMotion={reducedMotion} />
      <directionalLight position={[-18, 9, -28]} intensity={0.65} color="#7ea8ff" />
      <pointLight position={[hub[0], 4.0, hub[2] + 0.6]} intensity={25} distance={24} decay={2} color="#ffb347" />

      <Hills />
      {TREES.map((t, i) => <Tree key={i} spec={t} />)}

      {/* Ground */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]}>
        <planeGeometry args={[220, 220]} />
        <meshStandardMaterial map={groundTexture()} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.0, -1.5]} raycast={() => null}>
        <circleGeometry args={[19.5, 48]} />
        <meshBasicMaterial color="#2a3c78" transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>

      <Canal hour={hour} reducedMotion={reducedMotion} />
      <PumpHut pos={[11.2, 0, -5.6]} />
      <PumpHut pos={[11.2, 0, 2.2]} />
      <Paths />

      {fields.map((f) => (
        <FieldMesh
          key={f.id}
          f={f}
          windKmh={windKmh}
          reducedMotion={reducedMotion}
          showPin={representativeIds.has(f.id)}
          lang={lang}
          onSelect={onSelect}
        />
      ))}
      {selected ? <SelectedBeam field={selected} /> : null}

      <Houses houses={houses} alertedHouses={alertedHouses} reducedMotion={reducedMotion} />
      <HandPump pos={[4.15, 0, -7.55]} />
      <Hub hub={hub} reducedMotion={reducedMotion} packet={packet} />
      <Packet hub={hub} houses={houses} packet={packet} />
      <Mist density={0.45 + meanFrost * 0.78} speed={Math.max(0.3, windKmh)} reducedMotion={reducedMotion} />
      <Sparkles intensity={meanFrost} reducedMotion={reducedMotion} />

      <CameraRig preset={preset} selected={selected} />
      <FpsProbe onLow={onLowFps} />
    </>
  );
}
