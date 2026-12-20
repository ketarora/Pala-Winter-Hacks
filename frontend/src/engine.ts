/**
 * Frost engine — TypeScript port of backend/pala/engine.py + crops.json.
 * Same formulas, same thresholds (all PROVISIONAL). Deterministic, no network, no clock.
 * The LLM never computes risk. It only phrases what this module decided.
 */
export type Level = 'GREEN' | 'AMBER' | 'RED';
export const LEVELS: Level[] = ['GREEN', 'AMBER', 'RED'];

export interface Hour { time: string; temp_c: number; rh_pct: number; cloud_pct: number; wind_kmh: number }
export interface Stage { name: string; hi: string; to_das: number; watch_c: number; danger_c: number; sensitivity: string }
export interface Crop { en: string; hi: string; color: string; stages: Stage[] }

export const MODEL = {
  max_depression_c: 3.0,
  wind_mixing_kmh: 15.0,
  rh_ref: 90.0,
  rh_span: 50.0,
  action_lead_hours: 3,
  earliest_action_hour: 15,
};

export const CROPS: Record<string, Crop> = {
  mustard: {
    en: 'Mustard', hi: 'सरसों', color: '#EAC73E',
    stages: [
      { name: 'seedling', hi: 'अंकुर', to_das: 25, watch_c: 1.0, danger_c: -1.5, sensitivity: 'medium' },
      { name: 'vegetative', hi: 'बढ़वार', to_das: 50, watch_c: 0.5, danger_c: -2.0, sensitivity: 'medium' },
      { name: 'flowering', hi: 'फूल', to_das: 85, watch_c: 3.0, danger_c: 0.5, sensitivity: 'high' },
      { name: 'podding', hi: 'फली', to_das: 130, watch_c: 2.5, danger_c: 0.0, sensitivity: 'high' },
    ],
  },
  potato: {
    en: 'Potato', hi: 'आलू', color: '#5E8F6A',
    stages: [
      { name: 'vegetative', hi: 'बढ़वार', to_das: 45, watch_c: 2.5, danger_c: 0.0, sensitivity: 'high' },
      { name: 'tuber_bulking', hi: 'कंद', to_das: 100, watch_c: 2.0, danger_c: -0.5, sensitivity: 'medium_high' },
    ],
  },
  gram: {
    en: 'Gram', hi: 'चना', color: '#8FA85A',
    stages: [
      { name: 'vegetative', hi: 'बढ़वार', to_das: 45, watch_c: 1.0, danger_c: -1.0, sensitivity: 'medium' },
      { name: 'flowering', hi: 'फूल', to_das: 90, watch_c: 3.0, danger_c: 1.0, sensitivity: 'high' },
      { name: 'podding', hi: 'फली', to_das: 130, watch_c: 2.5, danger_c: 0.5, sensitivity: 'high' },
    ],
  },
  wheat: {
    en: 'Wheat', hi: 'गेहूँ', color: '#9DB36B',
    stages: [
      { name: 'tillering', hi: 'कल्ले', to_das: 80, watch_c: -1.0, danger_c: -3.5, sensitivity: 'low' },
      { name: 'heading', hi: 'बाली', to_das: 110, watch_c: 2.0, danger_c: 0.0, sensitivity: 'high' },
      { name: 'grain_fill', hi: 'दाना', to_das: 150, watch_c: 1.5, danger_c: -0.5, sensitivity: 'high' },
    ],
  },
};

export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function canopyDepression(cloudPct: number, windKmh: number, rhPct: number): number {
  const m = MODEL;
  const clear = 1 - clamp(cloudPct, 0, 100) / 100;
  const calm = clamp(1 - windKmh / m.wind_mixing_kmh, 0, 1);
  const dry = clamp((m.rh_ref - rhPct) / m.rh_span, 0, 1);
  return Math.round(m.max_depression_c * clear * (0.3 + 0.7 * calm) * (0.5 + 0.5 * dry) * 100) / 100;
}

export function nextDay(d: string): string {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

export function cropStage(crop: string, sowing: string, today: string): Stage & { das: number } {
  const c = CROPS[crop];
  if (!c) throw new Error('unknown crop: ' + crop);
  const das = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(sowing + 'T00:00:00Z')) / 86400000);
  for (const st of c.stages) if (das <= st.to_das) return { ...st, das };
  const last = c.stages[c.stages.length - 1];
  return { ...last, das, name: 'past_last_stage' };
}

export function applyScenario(hours: Hour[], deltaC = 0, clearCalm = false): Hour[] {
  return hours.map((h) => ({
    ...h,
    temp_c: h.temp_c + deltaC,
    cloud_pct: clearCalm ? 0 : h.cloud_pct,
    wind_kmh: clearCalm ? Math.min(h.wind_kmh, 3.0) : h.wind_kmh,
  }));
}

/** Keep exactly ONE night: night_date 18:00 .. next day 08:00 (inclusive). Times are naive local ISO strings. */
export function nightWindow(hours: Hour[], nightDate: string, startHour = 18, endHour = 8): Hour[] {
  const start = `${nightDate}T${String(startHour).padStart(2, '0')}:00`;
  const end = `${nextDay(nightDate)}T${String(endHour).padStart(2, '0')}:00`;
  return hours.filter((h) => h.time >= start && h.time <= end);
}

export function levelFor(canopy: number, watch: number, danger: number): Level {
  if (canopy <= danger) return 'RED';
  if (canopy <= watch) return 'AMBER';
  return 'GREEN';
}

/** 0 = no frost, 1 = deep frost. Used only for the 3D look, derived from the same thresholds. */
export function frostAmount(canopy: number, watch: number, danger: number): number {
  const hi = watch + 1.0;
  const lo = danger - 1.0;
  return clamp((hi - canopy) / (hi - lo), 0, 1);
}

export interface TracePoint { time: string; air_c: number; depression_c: number; canopy_c: number; level: Level }

export interface Assessment {
  level: Level; crop: string; stage: string; das: number; sensitivity: string;
  min_canopy_c: number; min_air_c: number; worst_hour: string;
  first_risk_hour: string | null; hours_below_watch: number; act_before: string | null;
  thresholds: { watch_c: number; danger_c: number };
  provisional: true; reasons: string[]; trace: TracePoint[];
}

function addHours(iso: string, hours: number): string {
  const d = new Date(iso + ':00');
  d.setHours(d.getHours() + hours);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function assessField(crop: string, sowing: string, today: string, night: Hour[], nowIso: string | null = null): Assessment {
  if (!night.length) throw new Error('empty night window');
  const st = cropStage(crop, sowing, today);
  const trace: TracePoint[] = [];
  const below: string[] = [];
  for (const h of night) {
    const dep = canopyDepression(h.cloud_pct, h.wind_kmh, h.rh_pct);
    const canopy = Math.round((h.temp_c - dep) * 100) / 100;
    trace.push({
      time: h.time, air_c: Math.round(h.temp_c * 100) / 100, depression_c: dep, canopy_c: canopy,
      level: levelFor(canopy, st.watch_c, st.danger_c),
    });
    if (canopy <= st.watch_c) below.push(h.time);
  }
  const worst = trace.reduce((a, b) => (b.canopy_c < a.canopy_c ? b : a));
  const level = levelFor(worst.canopy_c, st.watch_c, st.danger_c);

  let actBefore: string | null = null;
  if (below.length) {
    const first = below[0];
    const firstHour = Number(first.slice(11, 13));
    let act = addHours(first, -MODEL.action_lead_hours);
    // not earlier than 15:00 local on the day the night starts
    const floor = `${first.slice(0, 10)}T${String(MODEL.earliest_action_hour).padStart(2, '0')}:00`;
    if (floor <= first && act < floor) act = floor;
    if (firstHour <= 8) {
      // after-midnight risk: the evening before is what matters; lead from 15:00 the previous day
      const eve = `${night[0].time.slice(0, 10)}T15:00`;
      if (act < eve) act = eve;
    }
    if (nowIso && act < nowIso) act = nowIso < first ? nowIso : first;
    actBefore = act;
  }

  const hhmm = (iso: string) => iso.slice(11, 16);
  const reasons = [
    `Stage: ${st.name} (day ${st.das} after sowing), sensitivity ${st.sensitivity}.`,
    `Coldest estimated canopy ${worst.canopy_c} °C at ${hhmm(worst.time)} (air ${worst.air_c} °C − depression ${worst.depression_c} °C).`,
    `Thresholds: watch ≤ ${st.watch_c} °C, danger ≤ ${st.danger_c} °C (PROVISIONAL).`,
  ];

  return {
    level, crop, stage: st.name, das: st.das, sensitivity: st.sensitivity,
    min_canopy_c: worst.canopy_c, min_air_c: Math.min(...trace.map((t) => t.air_c)),
    worst_hour: worst.time, first_risk_hour: below[0] ?? null, hours_below_watch: below.length,
    act_before: actBefore, thresholds: { watch_c: st.watch_c, danger_c: st.danger_c },
    provisional: true, reasons, trace,
  };
}

/** Restraint rule: silent on GREEN, never repeat inside the cooldown, always escalate. */
export function shouldAlert(level: Level, lastLevel: Level | null, lastAlertAt: number | null, now: number, cooldownH = 20): [boolean, string] {
  if (level === 'GREEN') return [false, 'quiet: no risk for this crop at this stage'];
  if (lastAlertAt === null || lastLevel === null) return [true, 'first alert for this risk'];
  if (LEVELS.indexOf(level) > LEVELS.indexOf(lastLevel)) return [true, 'escalation'];
  if (now - lastAlertAt >= cooldownH * 3600_000) return [true, 'cooldown elapsed'];
  return [false, 'suppressed: already alerted within cooldown'];
}
