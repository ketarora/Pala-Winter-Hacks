import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { useStore } from './store';
import { VILLAGE_MAP, FORECASTS, HOUSES, HUB, HINDCAST } from './data';
import {
  CROPS, assessField, applyScenario, nightWindow, frostAmount, cropStage, shouldAlert,
  type Assessment, type Hour,
} from './engine';
import { offlineAdvisory } from './guard';
import { API_ON, liveAdvisory, liveAssess, type LiveAssessResponse } from './api';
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

function toView(field: FieldView['field'], a: Assessment, alertOverride?: { send: boolean; why: string }): FieldView {
  const [alert, why] = alertOverride ? [alertOverride.send, alertOverride.why] : shouldAlert(a.level, null, null, 0);
  return {
    field,
    level: a.level,
    stage: a.stage,
    das: a.das,
    watch_c: a.thresholds.watch_c,
    danger_c: a.thresholds.danger_c,
    min_canopy_c: a.min_canopy_c,
    min_air_c: a.min_air_c,
    first_risk_hour: a.first_risk_hour,
    act_before: a.act_before,
    hours_below_watch: a.hours_below_watch,
    trace: a.trace,
    reasons: a.reasons,
    alert,
    why,
  };
}

export default function App() {
  const s = useStore();
  const village = VILLAGE_MAP[s.villageId];
  const fc = FORECASTS[s.villageId];
  const reducedMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);
  const [liteLocal, setLiteLocal] = useState(() => new URLSearchParams(location.search).get('lite') === '1' || location.hash.includes('lite') || !hasWebGL());
  const lite = liteLocal || s.lite;

  const [liveData, setLiveData] = useState<{ key: string; data: LiveAssessResponse } | null>(null);
  const liveKey = `${s.villageId}|${s.deltaC}|${s.clearCalm}`;
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.lang = s.lang;
  }, [s.lang]);

  useEffect(() => {
    if (s.phoneOpen && railRef.current) {
      const el = railRef.current;
      requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
    }
  }, [s.phoneOpen, s.advisory]);

  // When VITE_API_BASE is wired, sync live Open-Meteo + DynamoDB restraint state from POST /api/assess
  useEffect(() => {
    if (!API_ON || s.mode !== 'tonight') {
      setLiveData(null);
      return;
    }
    let cancelled = false;
    const key = `${s.villageId}|${s.deltaC}|${s.clearCalm}`;
    const timer = setTimeout(() => {
      liveAssess(s.villageId, { delta_c: s.deltaC, clear_calm: s.clearCalm }).then((res) => {
        if (!cancelled && res && res.village_id === s.villageId) setLiveData({ key, data: res });
      });
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [s.villageId, s.deltaC, s.clearCalm, s.mode]);

  // Auto-play night animation (18:00 -> 08:00)
  useEffect(() => {
    if (!s.playingNight || s.mode !== 'tonight') return;
    const id = setInterval(() => {
      const cur = useStore.getState();
      if (cur.hourIndex >= 14) {
        cur.setPlayingNight(false);
      } else {
        cur.setHour(cur.hourIndex + 1);
      }
    }, 850);
    return () => clearInterval(id);
  }, [s.playingNight, s.mode]);

  /* Tonight: local deterministic engine for instant 60fps interaction, seamlessly upgraded when liveAssess responds.
     A live response is used only for the village + scenario that asked for it, so stale levels never show. */
  const liveNow = liveData && liveData.key === liveKey ? liveData.data : null;
  const tonight = useMemo(() => {
    const base = nightWindow(fc.hours, fc.nightDate);
    const hours: Hour[] = s.deltaC !== 0 || s.clearCalm ? applyScenario(base, s.deltaC, s.clearCalm) : base;
    const nowIso = `${fc.nightDate}T16:00`;
    const liveMap = liveNow
      ? new Map(liveNow.fields.map((item) => [item.field_id, item]))
      : null;
    const views = village.fields.map((f) => {
      const liveItem = liveMap?.get(f.id);
      if (liveItem && liveItem.assessment.trace?.length) {
        return toView(f, liveItem.assessment, liveItem.alert);
      }
      return toView(f, assessField(f.crop, f.sowing_date, fc.nightDate, hours, nowIso));
    });
    return { hours, views };
  }, [village, fc, s.deltaC, s.clearCalm, liveNow]);

  /* Time Machine: real ERA5 reanalysis night replayed through the same thresholds. */
  const tmNight = useMemo(() => HINDCAST.nights.find((n) => n.date === s.tmDate) ?? HINDCAST.nights[0], [s.tmDate]);
  const historyViews: FieldView[] = useMemo(() => village.fields.map((f) => {
    const hc = tmNight.crops[f.crop];
    const def = CROPS[f.crop];
    const st = def.stages.find((x) => x.name === hc.stage) ?? def.stages[def.stages.length - 1];
    const md = HINDCAST.assumptions.sowing_month_day?.[f.crop];
    const yr = Number(tmNight.date.slice(0, 4));
    const mo = Number(tmNight.date.slice(5, 7));
    const season = mo >= 7 ? yr : yr - 1;
    const pad = (n: number) => String(n).padStart(2, '0');
    const assumedSowing = md ? `${season}-${pad(md[0])}-${pad(md[1])}` : f.sowing_date;
    const das = Math.max(0, cropStage(f.crop, assumedSowing, tmNight.date).das);
    return {
      field: f,
      level: hc.level,
      stage: hc.stage,
      das,
      watch_c: st.watch_c,
      danger_c: st.danger_c,
      min_canopy_c: hc.min_canopy_c,
      min_air_c: tmNight.min_air_c,
      first_risk_hour: hc.first_risk_hour,
      act_before: null,
      hours_below_watch: 0,
      trace: null,
      alert: hc.alert,
      why: hc.why,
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
    let canopyC = v.min_canopy_c;
    let frost = frostAmount(v.min_canopy_c, v.watch_c, v.danger_c);
    if (!isHistory && v.trace) {
      const tp = v.trace[Math.min(hi, v.trace.length - 1)];
      level = tp.level;
      canopyC = tp.canopy_c;
      frost = frostAmount(tp.canopy_c, v.watch_c, v.danger_c);
    }
    const cropDef = CROPS[v.field.crop];
    return {
      id: v.field.id,
      x: v.field.x,
      z: v.field.z,
      w: v.field.w,
      d: v.field.d,
      color: cropDef.color,
      crop: v.field.crop,
      cropHi: cropDef.hi,
      cropEn: cropDef.en,
      farmer: v.field.farmer,
      stage: v.stage,
      canopyC,
      water: v.field.water,
      canalTurn: v.field.canal_turn_tonight,
      level,
      frost,
      selected: v.field.id === s.selectedId,
      sent: s.sentFieldIds.includes(v.field.id),
    };
  }), [views, hi, isHistory, s.selectedId, s.sentFieldIds]);

  const cur = isHistory ? null : tonight.hours[hi];
  const cloudPct = isHistory ? 10 : cur?.cloud_pct ?? 40;
  const windKmh = isHistory ? 4 : cur?.wind_kmh ?? 6;
  const meanFrost = sceneFields.reduce((a, f) => a + f.frost, 0) / Math.max(1, sceneFields.length);
  const skyHour = isHistory ? 9 : hi;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
      const st = useStore.getState();
      if (e.key === '1' || e.key === '2' || e.key === '3') st.setPreset(Number(e.key));
      else if (e.key === ' ') {
        if (st.mode === 'tonight') {
          e.preventDefault();
          if (!st.playingNight && st.hourIndex >= 14) st.setHour(0);
          st.setPlayingNight(!st.playingNight);
        }
      } else if (e.key === 'Escape') {
        if (st.provenanceOpen) st.setProvenanceOpen(false);
        else if (st.phoneOpen) st.setPhone(false);
        else if (st.hoodOpen) st.setHood(false);
        else st.select(null);
      } else if (e.key === 'ArrowRight' && st.mode === 'tonight') {
        st.setPlayingNight(false);
        st.setHour(st.hourIndex + 1);
      } else if (e.key === 'ArrowLeft' && st.mode === 'tonight') {
        st.setPlayingNight(false);
        st.setHour(st.hourIndex - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const nextRisk = () => {
    const riskFields = views.filter((v) => v.level !== 'GREEN');
    if (!riskFields.length) return;
    const idx = riskFields.findIndex((v) => v.field.id === s.selectedId);
    const next = riskFields[(idx + 1) % riskFields.length];
    s.select(next.field.id);
  };

  const sendAdvisory = () => {
    if (!sel || sel.level === 'GREEN' || s.sending) return;
    const view = sel;
    const local = offlineAdvisory(
      view.field.farmer,
      view.field.crop,
      { level: view.level, stage: view.stage, first_risk_hour: view.first_risk_hour },
      view.field.water,
      view.field.canal_turn_tonight,
    );
    if (!API_ON) {
      s.send(local, view.field.id, view.field.house);
      return;
    }
    s.setSending(true);
    liveAdvisory({
      village_id: s.villageId,
      field_id: view.field.id,
      assessment: { level: view.level, crop: view.field.crop, stage: view.stage, first_risk_hour: view.first_risk_hour },
      field: { farmer: view.field.farmer, crop: view.field.crop, crop_hi: CROPS[view.field.crop].hi, water: view.field.water, canal_turn_tonight: view.field.canal_turn_tonight },
    }).then((adv) => {
      useStore.getState().send(adv ?? local, view.field.id, view.field.house);
    });
  };

  const forecastSource: 'LIVE' | 'CACHED' = liveData?.data.forecast.source === 'LIVE' ? 'LIVE' : 'CACHED';
  const showInspector = Boolean(sel || (s.phoneOpen && s.advisory));

  return (
    <div className="app">
      <TopBar
        fc={fc}
        forecastSource={forecastSource}
        lite={lite}
        onToggleLite={() => {
          const next = !lite;
          setLiteLocal(next);
          s.setLite(next);
        }}
      />
      <main className="stage">
        {lite ? (
          <div className="lite-wrap">
            <LiteMap views={views} hourIndex={hi} />
            <div className="lite-caption">2D Grid view (no WebGL or toggled). Same deterministic frost engine and thresholds.</div>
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
              showLabels={s.showLabels}
              lang={s.lang}
              onSelect={(id) => s.select(id)}
              onLowFps={() => setLiteLocal(true)}
            />
          </Canvas>
        )}

        <Hud
          views={views}
          nightDate={fc.nightDate}
          tmNight={isHistory ? tmNight : null}
          onNextRisk={nextRisk}
        />

        {showInspector ? (
          <div className="inspector-rail" ref={railRef}>
            {sel ? <FieldCard view={sel} onSend={sendAdvisory} onHood={() => s.setHood(true, 'trace')} /> : null}
            {s.phoneOpen && s.advisory ? (
              <PhoneSim advisory={s.advisory} view={views.find((v) => v.field.id === s.phoneFieldId) ?? null} />
            ) : null}
          </div>
        ) : null}

        <Controls views={views} hours={tonight.hours} />

        {s.hoodOpen ? (
          <UnderTheHood
            view={sel}
            fc={fc}
            forecastSource={forecastSource}
            tmNight={isHistory ? tmNight : null}
          />
        ) : null}
      </main>
    </div>
  );
}
