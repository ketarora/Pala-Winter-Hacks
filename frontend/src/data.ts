import seedRaw from './data/villages.seed.json';
import forecastRaw from './data/forecast.cache.json';
import hindcastRaw from './data/hindcast.jan2006.json';
import { type Hour, type Level } from './engine';

export interface VillageField {
  id: string; farmer: string; crop: string; sowing_date: string;
  water: 'tubewell' | 'canal' | 'rainfed'; canal_turn_tonight: boolean | null;
  village_id: string; x: number; z: number; w: number; d: number; house: number;
}
export interface Village { id: string; name_en: string; name_hi: string; lat: number; lon: number; fields: VillageField[] }

/** House positions around the far edge of the village (x, z). Index = house id. */
export const HOUSES: { x: number; z: number }[] = [
  { x: -10.2, z: -8.2 }, { x: -6.2, z: -9.3 }, { x: -2.2, z: -8.9 },
  { x: 2.0, z: -9.2 }, { x: 6.0, z: -8.5 }, { x: 10.0, z: -9.3 },
];
export const HUB: [number, number, number] = [0, 0, -11.6];

const EXTRA_FARMERS = ['राकेश', 'सीता', 'जगदीश', 'मीना', 'ओमप्रकाश', 'शीला', 'नरेश', 'अनीता', 'प्रेम', 'सरोज', 'दलीप', 'रोशनी', 'किशन', 'संतोष', 'कविता', 'महेश', 'सुमन', 'राजबीर', 'पूनम', 'विनोद'];
const CROP_CYCLE = ['mustard', 'wheat', 'gram', 'potato', 'mustard', 'wheat', 'mustard', 'gram'];
const SOW_DAYS: Record<string, string[]> = {
  mustard: ['2026-10-22', '2026-10-28', '2026-11-04', '2026-11-10'],
  wheat: ['2026-11-10', '2026-11-16', '2026-11-22', '2026-11-26'],
  gram: ['2026-10-24', '2026-10-30', '2026-11-05'],
  potato: ['2026-10-28', '2026-11-04', '2026-11-08'],
};
const WATERS: ('tubewell' | 'canal' | 'rainfed')[] = ['tubewell', 'canal', 'rainfed', 'tubewell', 'canal'];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function nearestHouse(x: number): number {
  let best = 0;
  let bd = Infinity;
  HOUSES.forEach((h, i) => {
    const d = Math.abs(h.x - x);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/**
 * Seed data has 10 fields. For the 3D village we clone them deterministically to 16 (Hisar) and 14 (Ganganagar).
 * Every added farmer/field is SYNTHETIC, as labelled in the UI.
 */
function buildVillages(): Village[] {
  const out: Village[] = [];
  for (const v of seedRaw.villages as { id: string; name_en: string; name_hi: string; lat: number; lon: number; fields: Omit<VillageField, 'village_id' | 'x' | 'z' | 'w' | 'd' | 'house'>[] }[]) {
    const target = v.id === 'v-hisar' ? 16 : 14;
    const r = rng(v.id === 'v-hisar' ? 20261220 : 20261221);
    const list = [...v.fields];
    let k = 0;
    while (list.length < target) {
      const base = v.fields[k % v.fields.length];
      const crop = CROP_CYCLE[(list.length + k) % CROP_CYCLE.length];
      const sow = SOW_DAYS[crop][Math.floor(r() * SOW_DAYS[crop].length)];
      list.push({
        id: `${v.id === 'v-hisar' ? 'f' : 'g'}${String(list.length + 1).padStart(2, '0')}`,
        farmer: EXTRA_FARMERS[(k + (v.id === 'v-hisar' ? 0 : 7)) % EXTRA_FARMERS.length],
        crop, sowing_date: sow, water: WATERS[Math.floor(r() * WATERS.length)],
        canal_turn_tonight: r() > 0.5,
      });
      k++;
    }
    const fields: VillageField[] = list.slice(0, target).map((f, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = (col - 1.5) * 4.9 + (r() - 0.5) * 0.5;
      const z = (row - 1.5) * 3.85 + (r() - 0.5) * 0.4 + 0.4;
      const w = 3.55 + r() * 0.25;
      const d = 2.55 + r() * 0.2;
      const canal = f.water === 'canal' ? Boolean(f.canal_turn_tonight) : null;
      return { ...f, water: f.water as VillageField['water'], canal_turn_tonight: canal, village_id: v.id, x, z, w, d, house: nearestHouse(x) };
    });
    out.push({ id: v.id, name_en: v.name_en, name_hi: v.name_hi, lat: v.lat, lon: v.lon, fields });
  }
  return out;
}

export const VILLAGES: Village[] = buildVillages();
export const VILLAGE_MAP: Record<string, Village> = Object.fromEntries(VILLAGES.map((v) => [v.id, v]));

/* ---------------- Forecast (saved from Open-Meteo; always labelled CACHED) ---------------- */
interface ForecastRaw { source: string; fetched_at: string; lat: number; lon: number; hourly: { time: string[]; temperature_2m: number[]; relative_humidity_2m: number[]; cloud_cover: number[]; wind_speed_10m: number[] } }
export interface Forecast { source: 'CACHED'; fetched_at: string; lat: number; lon: number; hours: Hour[]; nightDate: string; nightDates: string[] }

function toHours(h: ForecastRaw['hourly']): Hour[] {
  const out: Hour[] = [];
  for (let i = 0; i < h.time.length; i++) {
    if (h.temperature_2m[i] === null || h.temperature_2m[i] === undefined) continue;
    out.push({ time: h.time[i], temp_c: h.temperature_2m[i], rh_pct: h.relative_humidity_2m[i], cloud_pct: h.cloud_cover[i], wind_kmh: h.wind_speed_10m[i] });
  }
  return out;
}

function forecastFor(villageId: string): Forecast {
  const raw = (forecastRaw as unknown as Record<string, ForecastRaw>)[villageId];
  const hours = toHours(raw.hourly);
  const times = new Set(hours.map((h) => h.time));
  const dates = [...new Set(hours.map((h) => h.time.slice(0, 10)))];
  const complete = dates.filter((d) => {
    const nd = new Date(d + 'T00:00:00Z'); nd.setUTCDate(nd.getUTCDate() + 1);
    const n = nd.toISOString().slice(0, 10);
    return times.has(`${d}T18:00`) && times.has(`${n}T08:00`);
  });
  const pref = raw.fetched_at.slice(0, 10);
  const nightDate = complete.includes(pref) ? pref : (complete[0] ?? dates[0]);
  return { source: 'CACHED', fetched_at: raw.fetched_at, lat: raw.lat, lon: raw.lon, hours, nightDate, nightDates: complete };
}

export const FORECASTS: Record<string, Forecast> = Object.fromEntries(VILLAGES.map((v) => [v.id, forecastFor(v.id)]));

/* ---------------- Hindcast (Time Machine) ---------------- */
export interface HindcastCrop { level: Level; stage: string; min_canopy_c: number; first_risk_hour: string | null; alert: boolean; why: string }
export interface HindcastNight { date: string; min_air_c: number; broadcast_style_alert: boolean; crops: Record<string, HindcastCrop> }
export interface Hindcast {
  nights: HindcastNight[]; per_crop: Record<string, { RED: number; AMBER: number; GREEN: number; alerts: number }>;
  broadcast_style_alert_nights: number; nights_assessed: number; highlight: [string, string] | null; note: string;
  assumptions: { sowing_month_day: Record<string, [number, number]>; thresholds: string; broadcast_baseline_c: string };
  range: [string, string];
}
export const HINDCAST = hindcastRaw as unknown as Hindcast;

export const DATA_LABELS = {
  farmers: 'SYNTHETIC',
  forecast: 'CACHED',
  hindcast: 'HINDCAST (ERA5 reanalysis)',
} as const;
