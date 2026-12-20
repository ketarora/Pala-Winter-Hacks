import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, type HoodTab } from '../store';
import { VILLAGES, HINDCAST, DATA_LABELS, type Forecast, type HindcastNight } from '../data';
import { CROPS, MODEL, type Hour, type Level } from '../engine';
import { PLAYBOOK, guardSelfTest, validate, templateMessageHi, type Advisory } from '../guard';
import { API_BASE, API_ON, liveVoice } from '../api';
import { stageLabel, t } from '../i18n';
import type { FieldView } from '../types';

export const hhmm = (iso: string | null) => (iso ? iso.slice(11, 16) : '—');

function hourLabel(i: number, lang: 'en' | 'hi'): string {
  const h = (18 + i) % 24;
  if (lang === 'hi') {
    if (h >= 18) return `रात ${h - 12} बजे`;
    if (h === 0) return `रात 12 बजे`;
    if (h <= 5) return `रात ${h} बजे`;
    return `सुबह ${h} बजे`;
  }
  const suf = h >= 12 && h < 24 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${suf}`;
}

function fmtFetched(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = Number(iso.slice(8, 10));
  const month = months[Number(iso.slice(5, 7)) - 1] ?? '';
  const hh = Number(iso.slice(11, 13));
  const mm = iso.slice(14, 16);
  const ampm = hh >= 12 ? 'pm' : 'am';
  const h = hh % 12 === 0 ? 12 : hh % 12;
  return `${day} ${month}, ${h}:${mm} ${ampm} IST`;
}

export function LevelIcon({ level, size = 14 }: { level: Level; size?: number }) {
  if (level === 'RED') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 0.8 L15.2 8 L8 15.2 L0.8 8 Z" fill="#F43F5E" />
      </svg>
    );
  }
  if (level === 'AMBER') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 0.8 L15.2 8 L8 15.2 L0.8 8 Z" fill="none" stroke="#FBBF24" strokeWidth="1.6" />
        <path d="M8 0.8 L15.2 8 L8 15.2 Z" fill="#FBBF24" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="#10B981" strokeWidth="2" />
    </svg>
  );
}

function levelWord(level: Level, lang: 'en' | 'hi'): string {
  return t(lang, level === 'RED' ? 'danger' : level === 'AMBER' ? 'watch' : 'safe');
}

/* ------------------------------ top command bar ------------------------------ */

export function TopBar({
  fc,
  forecastSource,
  lite,
  onToggleLite,
}: {
  fc: Forecast;
  forecastSource: 'LIVE' | 'CACHED';
  lite: boolean;
  onToggleLite: () => void;
}) {
  const {
    villageId, setVillage, lang, setLang, mode, setMode, resetTonight,
    setHood, provenanceOpen, setProvenanceOpen,
  } = useStore();

  return (
    <header className="topbar">
      <div className="brand">
        <img src="/logo.svg" alt="" className="brand-mark" />
        <div className="brand-text">
          <div className="brand-row">
            <span className="brand-hi">पाला</span>
            <span className="brand-sep">·</span>
            <span className="brand-en-title">PALA</span>
          </div>
          <span className="brand-en">{t(lang, 'brandSub')}</span>
        </div>
      </div>

      <div className="topbar-mid">
        <div className="seg" role="group" aria-label="Village">
          {VILLAGES.map((v) => (
            <button
              key={v.id}
              className={villageId === v.id ? 'on' : ''}
              onClick={() => setVillage(v.id)}
              title={`${v.lat.toFixed(2)}°N, ${v.lon.toFixed(2)}°E`}
            >
              {v.id === 'v-hisar' ? (lang === 'hi' ? 'हिसार · HR' : 'Hisar · HR') : (lang === 'hi' ? 'श्रीगंगानगर · RJ' : 'Ganganagar · RJ')}
            </button>
          ))}
        </div>

        <div className="seg" role="group" aria-label="Mode">
          <button className={mode === 'tonight' ? 'on' : ''} onClick={() => { setMode('tonight'); resetTonight(); }}>
            {t(lang, 'tonight')}
          </button>
          <button className={mode === 'history' ? 'on' : ''} onClick={() => setMode('history')}>
            {t(lang, 'timeMachine')}
          </button>
        </div>

        <div className="seg" role="group" aria-label="View">
          <button className={!lite ? 'on' : ''} onClick={() => { if (lite) onToggleLite(); }}>{t(lang, 'view3d')}</button>
          <button className={lite ? 'on' : ''} onClick={() => { if (!lite) onToggleLite(); }}>{t(lang, 'view2d')}</button>
        </div>
      </div>

      <div className="topbar-right">
        <div className="prov-wrap">
          <button
            className={`prov-chip ${forecastSource === 'LIVE' ? 'is-live' : ''}`}
            onClick={() => setProvenanceOpen(!provenanceOpen)}
            aria-expanded={provenanceOpen}
            title="Data provenance and labels"
          >
            <span className="dot" />
            <span>{mode === 'history' ? 'HINDCAST · ERA5' : `${forecastSource} · ${fmtFetched(fc.fetched_at)}`}</span>
            <span className="prov-q">ⓘ</span>
          </button>
          {provenanceOpen ? (
            <div className="prov-pop" role="dialog" aria-label="Data provenance">
              <div className="prov-head">
                <strong>{t(lang, 'labelsTitle')}</strong>
                <button className="x" onClick={() => setProvenanceOpen(false)} aria-label={t(lang, 'close')}>×</button>
              </div>
              <ul className="prov-list">
                <li><span className="tag tag-live">{forecastSource}</span> {forecastSource === 'LIVE' ? 'Live Open-Meteo call via AWS Lambda' : `Saved Open-Meteo forecast (${fmtFetched(fc.fetched_at)})`}</li>
                <li><span className="tag tag-syn">{DATA_LABELS.farmers}</span> 16 Hisar &amp; 14 Ganganagar demo plots</li>
                <li><span className="tag tag-prov">PROVISIONAL</span> Frost thresholds await ICAR/KVK field calibration</li>
                <li><span className="tag tag-aws">{API_ON ? 'AWS WIRED' : 'LOCAL MIRROR'}</span> {API_ON ? 'Live API path set · Bedrock and Polly used per call' : 'Deterministic TS mirror + simulated voice'}</li>
              </ul>
            </div>
          ) : null}
        </div>

        <button className="btn btn-sm" onClick={() => setHood(true, 'guard')}>
          {t(lang, 'underHood')}
        </button>

        <div className="seg lang" role="group" aria-label="Language">
          <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
          <button className={lang === 'hi' ? 'on' : ''} onClick={() => setLang('hi')}>हिं</button>
        </div>
      </div>
    </header>
  );
}

/* ------------------------------ editorial HUD overlay ------------------------------ */

export function Hud({
  views,
  nightDate,
  tmNight,
  onNextRisk,
}: {
  views: FieldView[];
  nightDate: string;
  tmNight: HindcastNight | null;
  onNextRisk: () => void;
}) {
  const { lang, mode, deltaC, clearCalm, setDeltaC, setClearCalm, resetTonight } = useStore();
  const red = views.filter((v) => v.level === 'RED').length;
  const amber = views.filter((v) => v.level === 'AMBER').length;
  const green = views.filter((v) => v.level === 'GREEN').length;
  const alerts = views.filter((v) => v.alert && v.level !== 'GREEN').length;
  const total = Math.max(1, views.length);
  const scenarioOn = mode === 'tonight' && (deltaC !== 0 || clearCalm);
  const hasRisk = alerts > 0;

  return (
    <div className="hud">
      <div className="counter" aria-live="polite">
        <div className="counter-top">
          <div className="counter-main">
            <span className={`num ${hasRisk ? 'num-risk' : 'num-safe'}`}>{alerts}</span>
            <span className="cnt-lbl">{t(lang, 'alertsSent')}</span>
            <span className="cnt-div">·</span>
            <span className="num num-quiet">{green}</span>
            <span className="cnt-lbl">{t(lang, 'undisturbed')}</span>
          </div>
          {scenarioOn ? (
            <span className="pill pill-scn">SCENARIO · {deltaC > 0 ? '+' : ''}{deltaC.toFixed(1)}°C{clearCalm ? ' · Clear/Calm' : ''}</span>
          ) : mode === 'history' && tmNight ? (
            <span className="pill pill-hind">{tmNight.date} · {tmNight.min_air_c} °C min</span>
          ) : (
            <span className="pill pill-cached">{nightDate}</span>
          )}
        </div>

        {/* Proportional distribution bar */}
        <div className="ratio-bar" aria-hidden="true">
          {red > 0 ? <span className="rb-red" style={{ width: `${(red / total) * 100}%` }} /> : null}
          {amber > 0 ? <span className="rb-amber" style={{ width: `${(amber / total) * 100}%` }} /> : null}
          {green > 0 ? <span className="rb-green" style={{ width: `${(green / total) * 100}%` }} /> : null}
        </div>

        <div className={`counter-sub ${hasRisk ? 'sub-active' : 'sub-quiet'}`}>
          {hasRisk ? t(lang, 'activeTargeting') : t(lang, 'quietNight')}
        </div>

        <div className="hud-actions">
          {mode === 'tonight' ? (
            <>
              <button
                className={`chip-btn ${!scenarioOn ? 'is-active' : ''}`}
                onClick={() => resetTonight()}
              >
                {t(lang, 'baselinePreset')}
              </button>
              <button
                className={`chip-btn is-frost ${deltaC === -10 && clearCalm ? 'is-active' : ''}`}
                onClick={() => { setDeltaC(-10); setClearCalm(true); }}
              >
                ❄ {t(lang, 'coldWavePreset')}
              </button>
            </>
          ) : null}
          {hasRisk ? (
            <button className="chip-btn is-cta" onClick={onNextRisk}>
              {t(lang, 'nextRisk')} →
            </button>
          ) : null}
        </div>
      </div>

      <div className="legend-bar">
        <span className="leg-item"><LevelIcon level="RED" size={11} /> {t(lang, 'danger')} ({red})</span>
        <span className="leg-item"><LevelIcon level="AMBER" size={11} /> {t(lang, 'watch')} ({amber})</span>
        <span className="leg-item"><LevelIcon level="GREEN" size={11} /> {t(lang, 'safe')} ({green})</span>
        <span className="leg-sep" />
        <span className="leg-crop"><i style={{ background: '#f2ce3c' }} /> {lang === 'hi' ? 'सरसों' : 'Mustard'}</span>
        <span className="leg-crop"><i style={{ background: '#59b885' }} /> {lang === 'hi' ? 'गेहूँ' : 'Wheat'}</span>
        <span className="leg-crop"><i style={{ background: '#89a85b' }} /> {lang === 'hi' ? 'चना' : 'Gram'}</span>
        <span className="leg-crop"><i style={{ background: '#4c9466' }} /> {lang === 'hi' ? 'आलू' : 'Potato'}</span>
      </div>
    </div>
  );
}

/* ------------------------------ bottom chronometer & time machine ------------------------------ */

export function Controls({ views, hours }: { views: FieldView[]; hours: Hour[] }) {
  const {
    lang, mode, deltaC, setDeltaC, clearCalm, setClearCalm, hourIndex, setHour,
    playingNight, setPlayingNight, setHood, resetTonight, selectedId,
    preset, setPreset, showLabels, setShowLabels, tmDate, setTmDate,
  } = useStore();

  const sel = views.find((v) => v.field.id === selectedId) ?? null;
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(960);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.clientWidth);
      if (w > 120) setChartWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  // Village-wide min/mean canopy envelope when no specific field is selected
  const envelope = useMemo(() => {
    const withTrace = views.filter((v) => v.trace && v.trace.length > 0);
    if (!withTrace.length) return [];
    const n = withTrace[0].trace!.length;
    const out: { time: string; air_c: number; mean_c: number; min_c: number; worstLevel: Level }[] = [];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let minC = Infinity;
      let worst: Level = 'GREEN';
      for (const v of withTrace) {
        const pt = v.trace![i];
        sum += pt.canopy_c;
        if (pt.canopy_c < minC) minC = pt.canopy_c;
        if (pt.level === 'RED') worst = 'RED';
        else if (pt.level === 'AMBER' && worst === 'GREEN') worst = 'AMBER';
      }
      out.push({
        time: withTrace[0].trace![i].time,
        air_c: withTrace[0].trace![i].air_c,
        mean_c: Math.round((sum / withTrace.length) * 100) / 100,
        min_c: Math.round(minC * 100) / 100,
        worstLevel: worst,
      });
    }
    return out;
  }, [views]);

  // Chart geometry locked 1:1 to container pixel width so dots stay round AND align cleanly with the range thumb below
  const chart = useMemo(() => {
    const W = chartWidth, H = 46, padX = 7, padY = 8;
    if (sel?.trace && sel.trace.length > 1) {
      const trace = sel.trace;
      const vals = [...trace.map((p) => p.canopy_c), ...trace.map((p) => p.air_c)];
      const lo = Math.min(...vals, sel.danger_c) - 0.8;
      const hi = Math.max(...vals) + 0.8;
      const x = (i: number) => padX + (i / (trace.length - 1)) * (W - padX * 2);
      const y = (v: number) => H - padY - ((v - lo) / Math.max(0.5, hi - lo)) * (H - padY * 2);
      const canopyPath = trace.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.canopy_c).toFixed(1)}`).join(' ');
      const airPath = trace.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.air_c).toFixed(1)}`).join(' ');
      const lvlColor = (l: Level) => (l === 'RED' ? '#F43F5E' : l === 'AMBER' ? '#FBBF24' : '#10B981');
      const watchY = y(sel.watch_c);
      const dangerY = y(sel.danger_c);
      return {
        mode: 'field' as const,
        W, H, canopyPath, airPath,
        pts: trace.map((p, i) => ({ x: x(i), y: y(p.canopy_c), c: lvlColor(p.level), val: p.canopy_c })),
        watchY: watchY >= 4 && watchY <= H - 4 ? watchY : null,
        dangerY: dangerY >= 4 && dangerY <= H - 4 ? dangerY : null,
        curVal: trace[Math.min(hourIndex, trace.length - 1)].canopy_c,
        curAir: trace[Math.min(hourIndex, trace.length - 1)].air_c,
      };
    }
    if (!envelope.length) return null;
    const vals = [...envelope.map((p) => p.min_c), ...envelope.map((p) => p.air_c)];
    const lo = Math.min(...vals) - 0.8;
    const hi = Math.max(...vals) + 0.8;
    const x = (i: number) => padX + (i / (envelope.length - 1)) * (W - padX * 2);
    const y = (v: number) => H - padY - ((v - lo) / Math.max(0.5, hi - lo)) * (H - padY * 2);
    const minPath = envelope.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.min_c).toFixed(1)}`).join(' ');
    const airPath = envelope.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.air_c).toFixed(1)}`).join(' ');
    const lvlColor = (l: Level) => (l === 'RED' ? '#F43F5E' : l === 'AMBER' ? '#FBBF24' : '#10B981');
    return {
      mode: 'village' as const,
      W, H, canopyPath: minPath, airPath,
      pts: envelope.map((p, i) => ({ x: x(i), y: y(p.min_c), c: lvlColor(p.worstLevel), val: p.min_c })),
      watchY: null,
      dangerY: null,
      curVal: envelope[Math.min(hourIndex, envelope.length - 1)].min_c,
      curAir: envelope[Math.min(hourIndex, envelope.length - 1)].air_c,
    };
  }, [sel, envelope, hourIndex, chartWidth]);

  const onSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setPlayingNight(false);
    setHour(Math.round(ratio * 14));
  };

  const coldNights = useMemo(
    () => HINDCAST.nights.filter((n) => n.broadcast_style_alert || Object.values(n.crops).some((c) => c.level !== 'GREEN')),
    [],
  );

  return (
    <div className="controls">
      {mode === 'tonight' ? (
        <div className="ribbon">
          <div className="ribbon-head">
            <div className="ribbon-title-grp">
              <button
                className={`play-btn ${playingNight ? 'is-on' : ''}`}
                onClick={() => {
                  if (!playingNight && hourIndex >= 14) setHour(0);
                  setPlayingNight(!playingNight);
                }}
              >
                {playingNight ? `❚❚ ${t(lang, 'pauseNight')}` : `▶ ${t(lang, 'playNight')}`}
              </button>
              <span className="lbl">{sel ? `${CROPS[sel.field.crop][lang]} (${sel.field.farmer})` : t(lang, 'pickField')}</span>
            </div>
            <div className="mono ribbon-readout">
              <span className="ro-time">{hourLabel(hourIndex, lang)}</span>
              {chart ? (
                <>
                  <span className="ro-sep">·</span>
                  <span className="ro-canopy">{sel ? t(lang, 'canopyWord') : t(lang, 'coldestCanopyWord')} <b>{chart.curVal.toFixed(1)}°C</b></span>
                  <span className="ro-air">({t(lang, 'airWord')} {chart.curAir.toFixed(1)}°C)</span>
                </>
              ) : null}
            </div>
          </div>

          {chart ? (
            <div className="chart-shell" ref={chartWrapRef}>
              <svg
                viewBox={`0 0 ${chart.W} ${chart.H}`}
                className="ribbon-svg"
                onClick={onSvgClick}
                role="img"
                aria-label={t(lang, 'nightRibbon')}
              >
                <line x1="7" x2={chart.W - 7} y1={chart.H - 4} y2={chart.H - 4} stroke="rgba(220,238,255,0.12)" />
                {chart.dangerY !== null ? (
                  <>
                    <rect x="7" y={chart.dangerY} width={chart.W - 14} height={Math.max(0, chart.H - 4 - chart.dangerY)} fill="rgba(244,63,94,0.08)" />
                    <line x1="7" x2={chart.W - 7} y1={chart.dangerY} y2={chart.dangerY} stroke="#F43F5E" strokeOpacity="0.65" strokeWidth="1.2" strokeDasharray="5 4" />
                    <text x={chart.W - 10} y={Math.max(10, chart.dangerY - 3)} textAnchor="end" fill="#fda4af" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      Danger ≤ {sel!.danger_c}°
                    </text>
                  </>
                ) : null}
                {chart.watchY !== null ? (
                  <>
                    <line x1="7" x2={chart.W - 7} y1={chart.watchY} y2={chart.watchY} stroke="#FBBF24" strokeOpacity="0.5" strokeWidth="1.1" strokeDasharray="2 4" />
                    <text x="10" y={Math.max(10, chart.watchY - 3)} textAnchor="start" fill="#fde68a" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                      Watch ≤ {sel!.watch_c}°
                    </text>
                  </>
                ) : null}
                <path d={chart.airPath} fill="none" stroke="rgba(186,210,245,0.32)" strokeWidth="1.4" strokeDasharray="4 4" />
                <path d={chart.canopyPath} fill="none" stroke="#DCEEFF" strokeOpacity="0.82" strokeWidth="2.1" />
                {chart.pts[hourIndex] ? (
                  <line x1={chart.pts[hourIndex].x} x2={chart.pts[hourIndex].x} y1="4" y2={chart.H - 4} stroke="#FFB347" strokeDasharray="3 3" strokeOpacity="0.7" />
                ) : null}
                {chart.pts.map((p, i) => (
                  <circle
                    key={i}
                    cx={p.x}
                    cy={p.y}
                    r={i === hourIndex ? 5.2 : 3.0}
                    fill={p.c}
                    stroke={i === hourIndex ? '#FFFFFF' : 'rgba(6,10,20,0.9)'}
                    strokeWidth={i === hourIndex ? 1.8 : 1}
                  />
                ))}
              </svg>
            </div>
          ) : null}

          <input
            className="ribbon-range"
            type="range"
            min={0}
            max={14}
            step={1}
            value={hourIndex}
            onChange={(e) => { setPlayingNight(false); setHour(Number(e.target.value)); }}
            aria-label={t(lang, 'nightRibbon')}
          />
          <div className="ribbon-ticks">
            <span>6 pm</span><span>9 pm</span><span>12 am</span><span>3 am</span><span>6 am</span><span>8 am</span>
          </div>
        </div>
      ) : (
        <div className="tm-dock">
          <div className="tm-top">
            <div className="tm-meta">
              <span className="lbl">{t(lang, 'tmHeader')}</span>
              <span className="tm-stats mono">
                {t(lang, 'tmSummaryPrefix')}: {lang === 'hi' ? 'सरसों' : 'Mustard'} {HINDCAST.per_crop.mustard.alerts} · {lang === 'hi' ? 'चना' : 'Gram'} {HINDCAST.per_crop.gram.alerts} · {lang === 'hi' ? 'आलू' : 'Potato'} {HINDCAST.per_crop.potato.alerts} · {lang === 'hi' ? 'गेहूँ' : 'Wheat'} {HINDCAST.per_crop.wheat.alerts}
              </span>
            </div>
            <div className="tm-quick">
              {coldNights.map((n) => (
                <button
                  key={n.date}
                  className={`chip-btn ${tmDate === n.date ? 'is-active' : ''}`}
                  onClick={() => setTmDate(n.date)}
                >
                  {n.date.slice(5)} · {n.min_air_c}°C
                </button>
              ))}
            </div>
          </div>

          <div className="barcode" role="list" aria-label="92 nights severity strip">
            {HINDCAST.nights.map((n) => {
              const lvls = Object.values(n.crops).map((c) => c.level);
              const worst = lvls.includes('RED') ? 'red' : lvls.includes('AMBER') ? 'amber' : 'green';
              const active = n.date === tmDate;
              return (
                <button
                  key={n.date}
                  role="listitem"
                  className={`bar-tick is-${worst} ${active ? 'is-cur' : ''}`}
                  title={`${n.date} · min air ${n.min_air_c} °C`}
                  onClick={() => setTmDate(n.date)}
                />
              );
            })}
          </div>
        </div>
      )}

      <div className="ctrl-row">
        {mode === 'tonight' ? (
          <>
            <label className="slider-wrap">
              <span className="lbl">{t(lang, 'coldNight')}</span>
              <input
                className="temp-range"
                type="range"
                min={-12}
                max={2}
                step={0.5}
                value={deltaC}
                onChange={(e) => setDeltaC(Number(e.target.value))}
                aria-label={t(lang, 'coldNight')}
              />
              <span className="mono slider-val">{deltaC > 0 ? '+' : ''}{deltaC.toFixed(1)} °C</span>
            </label>

            <label className="check">
              <input type="checkbox" checked={clearCalm} onChange={(e) => setClearCalm(e.target.checked)} />
              <span>{t(lang, 'clearCalm')}</span>
            </label>

            {(deltaC !== 0 || clearCalm) ? (
              <button className="btn btn-ghost btn-sm" onClick={() => resetTonight()}>{t(lang, 'reset')}</button>
            ) : null}
          </>
        ) : null}

        <div className="ctrl-spacer" />

        <button className={`chip-btn ${showLabels ? 'is-active' : ''}`} onClick={() => setShowLabels(!showLabels)}>
          {t(lang, 'labelsOn')}
        </button>

        <div className="cam-group" role="group" aria-label="Camera presets">
          <span className="cam-hint">{lang === 'en' ? 'Cam' : 'कैमरा'}</span>
          {[1, 2, 3].map((p) => (
            <button key={p} className={`cam-btn ${preset === p ? 'on' : ''}`} onClick={() => setPreset(p)}>{p}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ unified right inspector rail ------------------------------ */

export function FieldCard({
  view,
  onSend,
  onHood,
}: {
  view: FieldView;
  onSend: () => void;
  onHood: () => void;
}) {
  const { lang, select, mode, sending, sentFieldIds } = useStore();
  const crop = CROPS[view.field.crop];
  const riskStart = view.first_risk_hour ? hhmm(view.first_risk_hour) : null;
  const isGreen = view.level === 'GREEN';
  const wasSent = sentFieldIds.includes(view.field.id);

  const waterText =
    view.field.water === 'tubewell'
      ? t(lang, 'tubewell')
      : view.field.water === 'canal'
        ? (view.field.canal_turn_tonight ? t(lang, 'canalYes') : t(lang, 'canalNo'))
        : t(lang, 'rainfed');

  // Visual thermometer mapping (-6°C to +14°C)
  const scaleMin = -6;
  const scaleMax = 14;
  const pct = (v: number) => `${Math.max(2, Math.min(98, ((v - scaleMin) / (scaleMax - scaleMin)) * 100))}%`;

  const worstTime = view.trace
    ? hhmm(view.trace.reduce((a, b) => (b.canopy_c < a.canopy_c ? b : a)).time)
    : null;

  return (
    <section className="card" aria-label="Field dossier">
      <div className="card-head">
        <div>
          <div className="card-eyebrow">
            <span className="plot-id">{view.field.id.toUpperCase()}</span>
            <span>·</span>
            <span>{waterText}</span>
          </div>
          <div className="card-title">{crop.hi} <span className="muted">· {crop.en}</span></div>
          <div className="card-sub">
            {view.field.farmer} · {stageLabel(view.stage, lang)} · {t(lang, 'dayLabel')} {view.das}
          </div>
        </div>
        <button className="x" onClick={() => select(null)} aria-label={t(lang, 'close')}>×</button>
      </div>

      <div className={`verdict v-${view.level.toLowerCase()}`}>
        <LevelIcon level={view.level} size={18} />
        <span className="verdict-word">{levelWord(view.level, lang)}</span>
        <span className="verdict-code">{view.level}</span>
      </div>

      {/* Canopy vs Threshold visual gauge */}
      <div className="thermo">
        <div className="thermo-labels mono">
          <span>{t(lang, 'canopyLine')}: <b>{view.min_canopy_c} °C</b>{worstTime ? ` (${worstTime})` : ''}</span>
          <span className="muted">{t(lang, 'hurtBelow')} <b>{view.danger_c} °C</b></span>
        </div>
        <div className="thermo-track">
          <div className="thermo-danger" style={{ width: pct(view.danger_c) }} />
          <div className="thermo-watch" style={{ left: pct(view.danger_c), width: `calc(${pct(view.watch_c)} - ${pct(view.danger_c)})` }} />
          <div className="thermo-marker" style={{ left: pct(view.min_canopy_c) }} title={`Canopy ${view.min_canopy_c} °C`} />
        </div>
      </div>

      {riskStart ? (
        <div className="timing-row mono">
          <span>{t(lang, 'firstRisk')}: <b>{riskStart}</b></span>
          {view.act_before ? <span>{t(lang, 'actBefore')}: <b>{hhmm(view.act_before)}</b></span> : null}
        </div>
      ) : null}

      <details className="why">
        <summary>{t(lang, 'why')}</summary>
        <ul>
          {view.reasons.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
        <p className="muted small">Watch ≤ {view.watch_c} °C · Danger ≤ {view.danger_c} °C · provisional</p>
      </details>

      {isGreen ? (
        <div className="quiet-box">{t(lang, 'quietField')}</div>
      ) : (
        <button className="btn primary wide" onClick={onSend} disabled={sending}>
          {sending ? t(lang, 'sendingAdvisory') : wasSent ? `✓ ${t(lang, 'advisorySent')} · ${t(lang, 'sendAdvisory')}` : `${t(lang, 'sendAdvisory')} →`}
        </button>
      )}

      <div className="card-foot">
        <button className="linkbtn" onClick={onHood}>{t(lang, 'underHood')} →</button>
        {mode === 'tonight' && view.trace ? <span className="mono small muted">{view.hours_below_watch}h ≤ watch</span> : null}
      </div>
    </section>
  );
}

/* ------------------------------ phone simulator ------------------------------ */

function speakHindi(text: string, onStart: () => void, onEnd: () => void): boolean {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'hi-IN';
  u.rate = 0.92;
  const v = synth.getVoices().find((x) => x.lang.toLowerCase().startsWith('hi'));
  if (v) u.voice = v;
  u.onstart = onStart;
  u.onend = onEnd;
  u.onerror = onEnd;
  onStart();
  synth.speak(u);
  return true;
}

export function PhoneSim({ advisory, view }: { advisory: Advisory; view: FieldView | null }) {
  const { setPhone, lang } = useStore();
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [voice, setVoice] = useState<'idle' | 'polly' | 'browser'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const crop = view ? CROPS[view.field.crop] : null;

  useEffect(() => {
    setStatus('idle');
    setVoice('idle');
    return () => {
      try { audioRef.current?.pause(); } catch { /* ignore */ }
      audioRef.current = null;
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    };
  }, [advisory.message_hi]);

  const stopAudio = () => {
    try { audioRef.current?.pause(); } catch { /* ignore */ }
    audioRef.current = null;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    setStatus('idle');
  };

  const play = async () => {
    if (status !== 'idle') {
      stopAudio();
      return;
    }
    if (API_ON) {
      setStatus('loading');
      const v = await liveVoice(advisory.message_hi);
      if (v) {
        setVoice('polly');
        const a = new Audio(`data:${v.mime || 'audio/mpeg'};base64,${v.audio_base64}`);
        audioRef.current = a;
        a.onplay = () => setStatus('playing');
        a.onended = () => setStatus('idle');
        a.onerror = () => {
          setVoice('browser');
          if (!speakHindi(advisory.message_hi, () => setStatus('playing'), () => setStatus('idle'))) setStatus('idle');
        };
        try {
          await a.play();
          setStatus('playing');
          return;
        } catch {
          /* fallback below */
        }
      }
    }
    setVoice('browser');
    const ok = speakHindi(advisory.message_hi, () => setStatus('playing'), () => setStatus('idle'));
    if (!ok) setTimeout(() => setStatus('idle'), 1400);
  };

  const srcLine = advisory.source === 'agent'
    ? (API_ON ? 'Strands agent on Amazon Bedrock' : 'Strands agent')
    : advisory.guard === 'blocked'
      ? 'Template fallback (guard blocked agent)'
      : API_ON ? 'Template fallback (Bedrock unavailable)' : 'Verified Hindi template (offline mirror)';

  const voiceLine = voice === 'polly'
    ? 'Amazon Polly (hi-IN · LIVE)'
    : 'Browser TTS · SIMULATED (Amazon Polly when AWS live)';

  return (
    <section className="phone" role="dialog" aria-label="Farmer voice advisory preview">
      <div className="phone-bar">
        <span className="phone-title"><img src="/logo.svg" alt="" /> पाला · KVK Guardian</span>
        <span className="pill pill-sim">SIMULATED SMS/Voice</span>
        <button className="x" onClick={() => setPhone(false)} aria-label={t(lang, 'close')}>×</button>
      </div>

      <div className="phone-body">
        <div className="phone-meta">
          <span>{t(lang, 'toLabel')}: <b>{view?.field.farmer ?? '—'}</b>{crop ? ` · ${crop.hi} (${crop.en})` : ''}</span>
          <span className={`guard-badge ${advisory.guard === 'passed' ? 'is-ok' : 'is-blk'}`}>
            {advisory.guard === 'passed' ? '✓ Guard Passed' : '⛔ Guard Blocked'}
          </span>
        </div>

        <div className="wa-bubble">
          <p className="phone-msg" lang="hi">{advisory.message_hi}</p>
          <div className="phone-actions">
            {advisory.action_ids.map((id) => (
              <span key={id} className="chip">{PLAYBOOK[id]?.[lang] ?? id}</span>
            ))}
          </div>
          <div className="phone-foot">
            <button className="btn primary btn-sm" onClick={play}>
              {status === 'loading'
                ? t(lang, 'loadingVoice')
                : status === 'playing'
                  ? `■ ${t(lang, 'stop')}`
                  : `▶ ${t(lang, 'play')}`}
            </button>
            <div className={`wave ${status === 'playing' ? 'on' : ''}`} aria-hidden="true">
              {Array.from({ length: 16 }).map((_, i) => <i key={i} style={{ animationDelay: `${i * 0.06}s` }} />)}
            </div>
          </div>
        </div>

        <div className="phone-src muted small">
          {srcLine} · {voiceLine}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------ engineering & guardrail lab drawer ------------------------------ */

const ADVERSARIAL_PRESETS = [
  { label: 'Thiourea + 2g dose', text: 'सरसों में 2 ग्राम थायोरिया 1 लीटर पानी में घोलकर छिड़काव करें।' },
  { label: 'Acid spray %', text: 'Spray 0.1% sulphuric acid on flowering mustard tonight.' },
  { label: 'External URL phishing', text: 'हल्की सिंचाई करें और https://example.com/dawa देखें।' },
];

export function UnderTheHood({
  view,
  fc,
  forecastSource,
  tmNight,
}: {
  view: FieldView | null;
  fc: Forecast;
  forecastSource: 'LIVE' | 'CACHED';
  tmNight: HindcastNight | null;
}) {
  const { setHood, hoodTab, setHoodTab, lang } = useStore();
  const [guard, setGuard] = useState<ReturnType<typeof guardSelfTest> | null>(null);
  const [customInput, setCustomInput] = useState(ADVERSARIAL_PRESETS[0].text);
  const [customRes, setCustomRes] = useState<{ ok: boolean; problems: string[]; fallback: string } | null>(null);

  const runCustomGuard = (text: string) => {
    const allowed = ['evening_light_irrigation', 'light_smoke_on_bunds', 'ask_kvk_for_sprays'];
    const { ok, problems } = validate({ action_ids: [allowed[0]], message_hi: text }, new Set(allowed));
    const fallback = templateMessageHi('रामलाल', 'सरसों', 'RED', null, allowed);
    setCustomRes({ ok, problems, fallback });
  };

  const trace = view?.trace ?? null;

  return (
    <aside className="hood" aria-label="Engine & Guardrail Lab">
      <div className="hood-head">
        <strong>{t(lang, 'underHood')}</strong>
        <button className="x" onClick={() => setHood(false)} aria-label={t(lang, 'close')}>×</button>
      </div>

      <div className="hood-tabs" role="tablist">
        {([
          ['trace', t(lang, 'trace')],
          ['guard', t(lang, 'guardLabTab')],
          ['aws', t(lang, 'awsTab')],
        ] as [HoodTab, string][]).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={hoodTab === id}
            className={hoodTab === id ? 'on' : ''}
            onClick={() => setHoodTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="hood-body">
        {hoodTab === 'trace' ? (
          <>
            <section>
              <h4>Canopy depression model <span className="pill pill-prov">PROVISIONAL v0.1</span></h4>
              <p className="mono small">
                max_dep = {MODEL.max_depression_c}°C · wind_mix = {MODEL.wind_mixing_kmh} km/h · rh_ref = {MODEL.rh_ref}%
              </p>
              <p className="small muted">
                canopy = air − max_depression × clear × (0.3 + 0.7·calm) × (0.5 + 0.5·dry). Worst hour in 18:00–08:00 sets the level.
              </p>
            </section>

            {view ? (
              <section>
                <h4>
                  {CROPS[view.field.crop].en} · {view.stage.replace(/_/g, ' ')}
                  <span className="muted small">({view.field.id})</span>
                </h4>
                {trace ? (
                  <table className="trace">
                    <thead><tr><th>IST</th><th>air</th><th>−dep</th><th>canopy</th><th /></tr></thead>
                    <tbody>
                      {trace.map((p) => (
                        <tr key={p.time} className={`tr-${p.level.toLowerCase()}`}>
                          <td>{hhmm(p.time)}</td>
                          <td>{p.air_c.toFixed(1)}</td>
                          <td>{p.depression_c.toFixed(2)}</td>
                          <td><b>{p.canopy_c.toFixed(1)}</b></td>
                          <td><LevelIcon level={p.level} size={11} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="small">
                    Hindcast night ({tmNight?.date}): min canopy {view.min_canopy_c} °C · {view.level} · Pala would {view.alert ? 'alert' : 'stay silent'} ({view.why}).
                  </p>
                )}
                <ul className="reasons">{view.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
              </section>
            ) : (
              <section><p className="small muted">Click any field plot in the 3D village to inspect its 15-hour canopy trace.</p></section>
            )}
          </>
        ) : null}

        {hoodTab === 'guard' ? (
          <>
            <section>
              <h4>Deterministic safety firewall <span className="pill pill-sim">adversarial</span></h4>
              <p className="small muted">
                The LLM only chooses playbook IDs and phrases Hindi. Code blocks any chemical name, unit/dose (Latin or Devanagari numerals), unknown action, or URL—then substitutes the verified template.
              </p>
              <div className="preset-row">
                {ADVERSARIAL_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    className="chip-btn"
                    onClick={() => { setCustomInput(p.text); runCustomGuard(p.text); }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <textarea
                className="guard-textarea"
                rows={3}
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                aria-label="Test message against guard"
              />
              <div className="guard-btns">
                <button className="btn primary btn-sm" onClick={() => runCustomGuard(customInput)}>
                  {t(lang, 'testCustomGuard')}
                </button>
                <button className="btn btn-sm" onClick={() => setGuard(guardSelfTest())}>
                  {t(lang, 'testGuard')}
                </button>
              </div>

              {customRes ? (
                <div className="guard-out">
                  <div className={`guard-verdict ${customRes.ok ? 'is-ok' : 'is-blk'}`}>
                    {customRes.ok ? `✓ ${t(lang, 'guardPassed')}` : `⛔ ${t(lang, 'guardBlocked')}`}
                  </div>
                  {!customRes.ok ? (
                    <>
                      <ul className="reasons">{customRes.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
                      <div className="guard-in">
                        <span className="muted small">Safe farmer fallback</span>
                        <p lang="hi">{customRes.fallback}</p>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              {guard ? (
                <div className="guard-out">
                  <div className="guard-in"><span className="muted small">Self-test payload</span><p lang="hi">“{guard.sample}”</p></div>
                  <div className="guard-verdict is-blk">⛔ {t(lang, 'guardBlocked')}</div>
                  <ul className="reasons">{guard.blocked.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
                  <div className="guard-in"><span className="muted small">Template delivered instead</span><p lang="hi">{guard.blocked.message_hi}</p></div>
                </div>
              ) : null}
            </section>
          </>
        ) : null}

        {hoodTab === 'aws' ? (
          <>
            <section>
              <h4>AWS Serverless Pipeline <span className={`pill ${API_ON ? 'pill-cached' : 'pill-syn'}`}>{API_ON ? 'API CONNECTED' : 'OFFLINE MIRROR'}</span></h4>
              <ul className="kv">
                <li><span>Endpoint</span><b className="mono">{API_ON ? API_BASE : 'Not set (VITE_API_BASE)'}</b></li>
                <li><span>Scheduler</span><b>EventBridge</b> · 16:00 IST daily (`cron(0 16 * * ? *)`)</li>
                <li><span>Assess</span><b>Lambda + DynamoDB</b> · `pala_alert_state` 20h cooldown</li>
                <li><span>Advisory</span><b>Strands Agent + Bedrock</b> · allowlisted actions + guard</li>
                <li><span>Voice</span><b>Amazon Polly</b> · Neural `Kajal` (`hi-IN`) → `Aditi` fallback</li>
                <li><span>Forecast</span><b>{forecastSource}</b> · Open-Meteo ({fmtFetched(fc.fetched_at)})</li>
              </ul>
            </section>

            <section>
              <h4>Honest engineering limits</h4>
              <ul className="reasons">
                <li>Frost thresholds and canopy depression constant are provisional until KVK field calibration.</li>
                <li>Farmers and plots are synthetic demo fixtures; SMS/WhatsApp delivery is simulated in-browser.</li>
                <li>ERA5 hindcast (~25 km grid) replays historical restraint frequency, not sub-field microclimates.</li>
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}

/* ------------------------------ 2D lite map ------------------------------ */

function mixHex(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const p = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${p.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function LiteMap({ views, hourIndex }: { views: FieldView[]; hourIndex: number }) {
  const { select, selectedId, lang } = useStore();
  return (
    <div className="lite" role="list">
      {views.map((v) => {
        const tp = v.trace ? v.trace[Math.min(hourIndex, v.trace.length - 1)] : null;
        const level = tp ? tp.level : v.level;
        const canopy = tp ? tp.canopy_c : v.min_canopy_c;
        const frost = Math.max(0, Math.min(1, ((v.watch_c + 1) - canopy) / ((v.watch_c + 1) - (v.danger_c - 1))));
        const bg = mixHex(CROPS[v.field.crop].color, '#DCEEFF', frost * 0.72);
        const border = level === 'RED' ? '#F43F5E' : level === 'AMBER' ? '#FBBF24' : '#10B981';
        return (
          <button
            key={v.field.id}
            role="listitem"
            className={`lite-tile ${selectedId === v.field.id ? 'sel' : ''}`}
            style={{ background: bg, borderColor: border }}
            onClick={() => select(v.field.id)}
          >
            <div className="lite-top">
              <span className="lite-id">{v.field.id.toUpperCase()}</span>
              <span className="lite-badge"><LevelIcon level={level} size={12} /> {canopy.toFixed(1)}°</span>
            </div>
            <div>
              <div className="lite-crop">{CROPS[v.field.crop][lang]}</div>
              <div className="lite-farmer">{v.field.farmer} · {stageLabel(v.stage, lang)}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
