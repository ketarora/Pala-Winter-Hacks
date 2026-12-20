import { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { useStore } from './store';
import { VILLAGE_MAP, FORECASTS, HOUSES, HUB, HINDCAST } from './data';
import {
  CROPS, MODEL, assessField, applyScenario, nightWindow, frostAmount, cropStage, shouldAlert,
  type Assessment, type Hour,
} from './engine';
import { offlineAdvisory } from './guard';
import { API_ON, liveAdvisory } from './api';
import { VillageScene, type SceneField } from './scene/Village';
import { TopBar, Hud, Controls, FieldCard, UnderTheHood, PhoneSim, LiteMap } from './components/Ui';
import type { FieldView } from './types';

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

function toView(field: FieldView['field'], a: Assessment): FieldView {
  const [alert, why] = shouldAlert(a.level, null, null, 0);
  return {
    field, level: a.level, stage: a.stage, das: a.das, watch_c: a.thresholds.watch_c, danger_c: a.thresholds.danger_c,
    min_canopy_c: a.min_canopy_c, min_air_c: a.min_air_c, first_risk_hour: a.first_risk_hour, act_before: a.act_before,
    hours_below_watch: a.hours_below_watch, trace: a.trace, reasons: a.reasons, alert, why,
  };
}

export default function App() {
  const s = useStore();
  const village = VILLAGE_MAP[s.villageId];
  const fc = FORECASTS[s.villageId];
  const reducedMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);
  const [liteLocal, setLiteLocal] = useState(() => new URLSearchParams(location.search).get('lite') === '1' || location.hash.includes('lite') || !hasWebGL());
  const lite = liteLocal || s.lite;

  /* Tonight: real (saved) forecast + optional what-if scenario, assessed per field by the deterministic engine. */
  const tonight = useMemo(() => {
    const base = nightWindow(fc.hours, fc.nightDate);
    const hours: Hour[] = s.deltaC !== 0 || s.clearCalm ? applyScenario(base, s.deltaC, s.clearCalm) : base;
    const nowIso = `${fc.nightDate}T16:00`;
    const views = village.fields.map((f) => toView(f, assessField(f.crop, f.sowing_date, fc.nightDate, hours, nowIso)));
    return { hours, views };
  }, [village, fc, s.deltaC, s.clearCalm]);

  /* Time Machine: real ERA5 reanalysis night replayed through the same thresholds. No hourly trace stored. */
  const tmNight = useMemo(() => HINDCAST.nights.find((n) => n.date === s.tmDate) ?? HINDCAST.nights[0], [s.tmDate]);
  const historyViews: FieldView[] = useMemo(() => village.fields.map((f) => {
    const hc = tmNight.crops[f.crop];
    const def = CROPS[f.crop];
    const st = def.stages.find((x) => x.name === hc.stage) ?? def.stages[def.stages.length - 1];
    // The hindcast used ASSUMED sowing dates (see MODEL_CARD); show days-after-sowing against that same assumption.
    const md = HINDCAST.assumptions.sowing_month_day?.[f.crop];
    const yr = Number(tmNight.date.slice(0, 4));
    const mo = Number(tmNight.date.slice(5, 7));
    const season = mo >= 7 ? yr : yr - 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    const assumedSowing = md ? `${season}-${pad(md[0])}-${pad(md[1])}` : f.sowing_date;
    const das = Math.max(0, cropStage(f.crop, assumedSowing, tmNight.date).das);
    return {
      field: f, level: hc.level, stage: hc.stage, das, watch_c: st.watch_c, danger_c: st.danger_c,
      min_canopy_c: hc.min_canopy_c, min_air_c: tmNight.min_air_c, first_risk_hour: hc.first_risk_hour, act_before: null,
      hours_below_watch: 0, trace: null, alert: hc.alert, why: hc.why,
      reasons: [
        `Hindcast night ${tmNight.date} (ERA5 reanalysis, ~25 km) replayed through the same engine.`,
        `Assumed sowing date for ${def.en.toLowerCase()}; stage ${hc.stage}. Thresholds are PROVISIONAL.`,
        `Restraint rule: ${hc.alert ? 'alert sent' : 'no alert'} (${hc.why}).`,
      ],
    };
  }), [village, tmNight]);

  const isHistory = s.mode === 'history';
  const views = isHistory ? historyViews : tonight.views;
  const sel = views.find((v) => v.field.id === s.selectedId) ?? null;
  const hi = Math.min(s.hourIndex, Math.max(0, tonight.hours.length - 1));

  const sceneFields: SceneField[] = useMemo(() => views.map((v) => {
    let level = v.level;
    let frost = frostAmount(v.min_canopy_c, v.watch_c, v.danger_c);
    if (!isHistory && v.trace) {
      const tp = v.trace[Math.min(hi, v.trace.length - 1)];
      level = tp.level;
      frost = frostAmount(tp.canopy_c, v.watch_c, v.danger_c);
    }
    return {
      id: v.field.id, x: v.field.x, z: v.field.z, w: v.field.w, d: v.field.d,
      color: CROPS[v.field.crop].color, level, frost, selected: v.field.id === s.selectedId,
    };
  }), [views, hi, isHistory, s.selectedId]);

  const cur = isHistory ? null : tonight.hours[hi];
  const cloudPct = isHistory ? 10 : cur?.cloud_pct ?? 40;
  const windKmh = isHistory ? 4 : cur?.wind_kmh ?? 6;
  const meanFrost = sceneFields.reduce((a, f) => a + f.frost, 0) / Math.max(1, sceneFields.length);
  // The sky, moon, stars and lights follow the scrubbed hour. Time Machine has no hourly trace: use 3 am.
  const skyHour = isHistory ? 9 : hi;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
      const st = useStore.getState();
      if (e.key === '1' || e.key === '2' || e.key === '3') st.setPreset(Number(e.key));
      else if (e.key === 'Escape') {
        if (st.phoneOpen) st.setPhone(false);
        else if (st.hoodOpen) st.setHood(false);
        else st.select(null);
      } else if (e.key === 'ArrowRight' && st.mode === 'tonight') st.setHour(st.hourIndex + 1);
      else if (e.key === 'ArrowLeft' && st.mode === 'tonight') st.setHour(st.hourIndex - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sendAdvisory = () => {
    if (!sel || sel.level === 'GREEN') return;
    const view = sel;
    const local = offlineAdvisory(
      view.field.farmer, view.field.crop,
      { level: view.level, stage: view.stage, first_risk_hour: view.first_risk_hour },
      view.field.water, view.field.canal_turn_tonight,
    );
    if (!API_ON) {
      s.send(local, view.field.id, view.field.house);
      return;
    }
    // Live path: Lambda -> Strands agent on Bedrock -> guard. If the API fails, the offline template is used.
    liveAdvisory({
      village_id: s.villageId, field_id: view.field.id,
      assessment: { level: view.level, crop: view.field.crop, stage: view.stage, first_risk_hour: view.first_risk_hour },
      field: { farmer: view.field.farmer, crop: view.field.crop, crop_hi: CROPS[view.field.crop].hi, water: view.field.water, canal_turn_tonight: view.field.canal_turn_tonight },
    }).then((adv) => {
      useStore.getState().send(adv ?? local, view.field.id, view.field.house);
    });
  };

  return (
    <div className="app">
      <TopBar fc={fc} />
      <main className="stage">
        {lite ? (
          <div className="lite-wrap">
            <LiteMap views={views} hourIndex={hi} />
            <div className="lite-caption">2D lite view (no WebGL or ?lite=1). Same engine, same badges.</div>
          </div>
        ) : (
          <Canvas
            dpr={[1, 1.75]}
            camera={{ position: [0, 11.5, 24], fov: 45, near: 0.1, far: 400 }}
            gl={{ antialias: true, powerPreference: 'high-performance' }}
            onPointerMissed={() => s.select(null)}
          >
            <VillageScene
              fields={sceneFields}
              cloudPct={cloudPct}
              windKmh={windKmh}
              meanFrost={meanFrost}
              hour={skyHour}
              packet={s.packet}
              houses={HOUSES}
              hub={HUB}
              reducedMotion={reducedMotion}
              preset={s.preset}
              onSelect={(id) => s.select(id)}
              onLowFps={() => setLiteLocal(true)}
            />
          </Canvas>
        )}

        <Hud views={views} nightDate={fc.nightDate} tmNight={isHistory ? tmNight : null} />

        {sel ? <FieldCard view={sel} onSend={sendAdvisory} onHood={() => s.setHood(true)} /> : null}

        <Controls views={views} hours={tonight.hours} />

        {s.phoneOpen && s.advisory ? (
          <PhoneSim advisory={s.advisory} view={views.find((v) => v.field.id === s.phoneFieldId) ?? null} />
        ) : null}

        {s.hoodOpen ? <UnderTheHood view={sel} fc={fc} tmNight={isHistory ? tmNight : null} /> : null}
      </main>
      <footer className="foot">
        <span>Pala · Winter Hacks 2026 · Team Homosapiens</span>
        <span className="foot-sep">risk = deterministic engine (v0.1) · LLM phrases only · guard blocks any chemical name or dose</span>
      </footer>
    </div>
  );
}
