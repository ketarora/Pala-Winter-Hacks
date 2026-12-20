import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { VILLAGES, VILLAGE_MAP, HINDCAST, DATA_LABELS, type Forecast, type HindcastNight } from '../data';
import { CROPS, MODEL, type Hour, type Level } from '../engine';
import { PLAYBOOK, guardSelfTest, type Advisory } from '../guard';
import { API_ON, liveVoice } from '../api';
import { t } from '../i18n';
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
  return `${h12} ${suf}`;
}

/** fetched_at is stored as an IST (+05:30) ISO string; format its own wall-clock fields so the browser timezone does not matter. */
function fmtFetched(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = Number(iso.slice(8, 10));
  const month = months[Number(iso.slice(5, 7)) - 1];
  const hh = Number(iso.slice(11, 13));
  const mm = iso.slice(14, 16);
  const ampm = hh >= 12 ? 'pm' : 'am';
  const h = hh % 12 === 0 ? 12 : hh % 12;
  return `${day} ${month}, ${h}:${mm} ${ampm} IST`;
}

export function LevelIcon({ level, size = 16 }: { level: Level; size?: number }) {
  if (level === 'RED') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 0.8 L15.2 8 L8 15.2 L0.8 8 Z" fill="#FF4F7B" />
      </svg>
    );
  }
  if (level === 'AMBER') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 0.8 L15.2 8 L8 15.2 L0.8 8 Z" fill="none" stroke="#EAC73E" strokeWidth="1.6" />
        <path d="M8 0.8 L15.2 8 L8 15.2 Z" fill="#EAC73E" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="#3CC4A8" strokeWidth="2" />
    </svg>
  );
}

function levelWord(level: Level, lang: 'en' | 'hi'): string {
  return t(lang, level === 'RED' ? 'danger' : level === 'AMBER' ? 'watch' : 'safe');
}

/* ------------------------------ top bar ------------------------------ */

export function TopBar({ fc }: { fc: Forecast }) {
  const { villageId, setVillage, lang, setLang, mode, setMode, tmDate, setTmDate, resetTonight, deltaC, clearCalm } = useStore();
  const night = HINDCAST.nights.find((n) => n.date === tmDate) ?? HINDCAST.nights[0];

  return (
    <header className="topbar">
      <div className="brand">
        <img src="/logo.svg" alt="" className="brand-mark" />
        <div className="brand-text">
          <span className="brand-hi">पाला</span>
          <span className="brand-en">Pala · quiet frost guardian</span>
        </div>
      </div>

      <div className="topbar-mid">
        <select aria-label="Village" value={villageId} onChange={(e) => setVillage(e.target.value)}>
          {VILLAGES.map((v) => (
            <option key={v.id} value={v.id}>{v.name_en}</option>
          ))}
        </select>

        <div className="seg" role="group" aria-label="Data mode">
          <button className={mode === 'tonight' ? 'on' : ''} onClick={() => { setMode('tonight'); resetTonight(); }}>{t(lang, 'tonight')}</button>
          <button className={mode === 'history' ? 'on' : ''} onClick={() => setMode('history')}>{t(lang, 'timeMachine')}</button>
        </div>

        {mode === 'history' ? (
          <select aria-label="Past night" value={tmDate} onChange={(e) => setTmDate(e.target.value)}>
            {HINDCAST.nights.map((n) => (
              <option key={n.date} value={n.date}>
                {n.date} · min air {n.min_air_c} °C{n.broadcast_style_alert ? ' · cold' : ''}
              </option>
            ))}
          </select>
        ) : (
          <span className="pill pill-cached" title={`Saved from Open-Meteo at ${fc.fetched_at}`}>
            <span className="dot" /> {t(lang, 'forecast')} · {DATA_LABELS.forecast} · {fmtFetched(fc.fetched_at)}
          </span>
        )}
        {mode === 'history' && <span className="pill pill-hind">HINDCAST · ERA5 reanalysis</span>}
      </div>

      <div className="topbar-right">
        <div className="seg lang" role="group" aria-label="Language">
          <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
          <button className={lang === 'hi' ? 'on' : ''} onClick={() => setLang('hi')}>हिं</button>
        </div>
      </div>
    </header>
  );
}

/* ------------------------------ HUD overlay ------------------------------ */

export function Hud({ views, nightDate, tmNight }: { views: FieldView[]; nightDate: string; tmNight: HindcastNight | null }) {
  const { lang, mode, deltaC, clearCalm, hourIndex } = useStore();
  const alerts = views.filter((v) => v.alert && v.level !== 'GREEN').length;
  const quiet = views.filter((v) => v.level === 'GREEN').length;
  const scenarioOn = mode === 'tonight' && (deltaC !== 0 || clearCalm);
  return (
    <div className="hud">
      <div className="counter" aria-live="polite">
        <div className="counter-main">
          <b>{alerts}</b> {t(lang, 'alertsSent')} · <b>{quiet}</b> {t(lang, 'undisturbed')}
        </div>
        {alerts === 0 ? <div className="quiet-line">{t(lang, 'quietNight')}</div> : null}
      </div>
      <div className="labels">
        {mode === 'history' ? (
          <span className="pill pill-hind">HINDCAST (ERA5 reanalysis)</span>
        ) : scenarioOn ? (
          <span className="pill pill-scn">SCENARIO · what-if</span>
        ) : (
          <span className="pill pill-cached">CACHED forecast · {nightDate} night</span>
        )}
        <span className="pill pill-syn">SYNTHETIC farmers</span>
        <span className="pill pill-prov" title="Thresholds are provisional and not yet calibrated against field observations">PROVISIONAL thresholds</span>
        {tmNight ? (
          <span className="tm-line">
            {tmNight.date} · min air {tmNight.min_air_c} °C · broadcast-style alert: {tmNight.broadcast_style_alert ? 'yes' : 'no'} ·{' '}
            {mode === 'history' ? `hour shown: night verdict` : `${hourLabel(Math.min(14, hourIndex), lang)}`}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------ controls ------------------------------ */

export function Controls({ views, hours }: { views: FieldView[]; hours: Hour[] }) {
  const { lang, mode, deltaC, setDeltaC, clearCalm, setClearCalm, hourIndex, setHour, setHood, resetTonight, selectedId, select } = useStore();

  const meanCanopy = useMemo(() => {
    const withTrace = views.filter((v) => v.trace);
    if (!withTrace.length) return [];
    const n = withTrace[0].trace!.length;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const v of withTrace) sum += v.trace![i].canopy_c;
      out.push(sum / withTrace.length);
    }
    return out;
  }, [views]);

  const sel = views.find((v) => v.field.id === selectedId) ?? null;
  const trace = sel?.trace ?? null;

  const ribbon = useMemo(() => {
    if (!trace) return null;
    const W = 620, H = 46, pad = 6;
    const vals = trace.map((p) => p.canopy_c);
    const lo = Math.min(...vals) - 0.5;
    const hi = Math.max(...vals) + 0.5;
    const x = (i: number) => pad + (i / (trace.length - 1)) * (W - pad * 2);
    const y = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - pad * 2);
    const d = trace.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.canopy_c).toFixed(1)}`).join(' ');
    const lvlColor = (l: Level) => (l === 'RED' ? '#FF4F7B' : l === 'AMBER' ? '#EAC73E' : '#3CC4A8');
    const watchY = y(sel!.watch_c);
    const dangerY = y(sel!.danger_c);
    return {
      W, H, d,
      pts: trace.map((p, i) => ({ cx: x(i), cy: y(p.canopy_c), c: lvlColor(p.level), time: p.time })),
      // Threshold lines are clamped to the plot box; flagged when they sit outside the drawn range.
      watch: { y: Math.max(pad, Math.min(H - pad, watchY)), inRange: watchY >= 0 && watchY <= H },
      danger: { y: Math.max(pad, Math.min(H - pad, dangerY)), inRange: dangerY >= 0 && dangerY <= H },
    };
  }, [trace, sel]);

  return (
    <div className="controls">
      {mode === 'tonight' ? (
        <div className="ribbon">
          <div className="ribbon-head">
            <span className="lbl">{t(lang, 'nightRibbon')}</span>
            <span className="mono">{hourLabel(hourIndex, lang)}{sel ? ` · ${CROPS[sel.field.crop].en}: ${trace ? trace[Math.min(hourIndex, trace.length - 1)].canopy_c : sel.min_canopy_c} °C` : ''}</span>
          </div>
          {ribbon ? (
            <svg viewBox={`0 0 ${ribbon.W} ${ribbon.H + 20}`} className="ribbon-svg" preserveAspectRatio="none" aria-hidden="true">
              <line x1="0" x2={ribbon.W} y1={ribbon.H + 10} y2={ribbon.H + 10} stroke="rgba(217,241,255,0.15)" />
              {ribbon.danger.inRange ? <line x1="0" x2={ribbon.W} y1={ribbon.danger.y} y2={ribbon.danger.y} stroke="#FF4F7B" strokeOpacity="0.55" strokeWidth="1.4" strokeDasharray="5 5" /> : null}
              {ribbon.watch.inRange ? <line x1="0" x2={ribbon.W} y1={ribbon.watch.y} y2={ribbon.watch.y} stroke="#EAC73E" strokeOpacity="0.5" strokeWidth="1.4" strokeDasharray="2 5" /> : null}
              <path d={ribbon.d} fill="none" stroke="#D9F1FF" strokeOpacity="0.6" strokeWidth="2.2" />
              {ribbon.pts.map((p, i) => (
                <circle key={i} cx={p.cx} cy={p.cy} r={i === hourIndex ? 6 : 3.6} fill={p.c} stroke={i === hourIndex ? '#D9F1FF' : 'none'} strokeWidth="1.6" />
              ))}
              <line x1={ribbon.pts[hourIndex]?.cx} x2={ribbon.pts[hourIndex]?.cx} y1="0" y2={ribbon.H + 10} stroke="#D9F1FF" strokeDasharray="3 3" strokeOpacity="0.35" />
            </svg>
          ) : (
            <div className="ribbon-empty">{t(lang, 'pickField')}</div>
          )}
          <input
            className="ribbon-range"
            type="range" min={0} max={14} step={1} value={hourIndex}
            onChange={(e) => setHour(Number(e.target.value))}
            aria-label={t(lang, 'nightRibbon')}
          />
          <div className="ribbon-ticks"><span>6 pm</span><span>12 am</span><span>6 am</span><span>8 am</span></div>
        </div>
      ) : (
        <div className="ribbon ribbon-tm">
          <span className="lbl">{t(lang, 'timeMachine')}</span>
          <span className="tm-explain">ERA5 replay has no hourly trace, so each field shows its full-night verdict. Alerts follow the same restraint rule.</span>
        </div>
      )}

      <div className="ctrl-row">
        {mode === 'tonight' ? (
          <label className="slider-wrap">
            <span className="lbl">{t(lang, 'coldNight')}</span>
            <input
              type="range" min={-12} max={2} step={0.5} value={deltaC}
              onChange={(e) => setDeltaC(Number(e.target.value))}
              aria-label={t(lang, 'coldNight')}
            />
            <span className="mono slider-val">{deltaC > 0 ? '+' : ''}{deltaC.toFixed(1)} °C</span>
          </label>
        ) : null}

        {mode === 'tonight' ? (
          <label className="check">
            <input type="checkbox" checked={clearCalm} onChange={(e) => setClearCalm(e.target.checked)} />
            <span>{t(lang, 'clearCalm')}</span>
          </label>
        ) : null}

        {mode === 'tonight' ? (
          <button
            className="btn ghost"
            title="Scenario preset: −10 °C, clear and calm (what-if, not a forecast)"
            onClick={() => { setDeltaC(-10); setClearCalm(true); }}
          >
            {lang === 'en' ? 'Cold-wave what-if' : 'शीतलहर परिदृश्य'}
          </button>
        ) : null}

        <div className="ctrl-spacer" />

        {mode === 'tonight' && (deltaC !== 0 || clearCalm) ? (
          <button className="btn ghost" onClick={() => { resetTonight(); }}>{lang === 'en' ? 'Reset' : 'रीसेट'}</button>
        ) : null}

        <span className="cam-hint" title="Camera presets">{lang === 'en' ? 'Cam' : 'कैमरा'} <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd></span>
        <button className="btn" onClick={() => setHood(true)}>{t(lang, 'underHood')} ▴</button>
      </div>
    </div>
  );
}

/* ------------------------------ field card ------------------------------ */

export function FieldCard({ view, onSend, onHood }: { view: FieldView; onSend: () => void; onHood: () => void }) {
  const { lang, select, mode } = useStore();
  const crop = CROPS[view.field.crop];
  const riskStart = view.first_risk_hour ? hhmm(view.first_risk_hour) : null;
  const isGreen = view.level === 'GREEN';
  return (
    <aside className="card" aria-label="Field card">
      <div className="card-head">
        <div>
          <div className="card-title">{crop.hi} <span className="muted">· {crop.en}</span></div>
          <div className="card-sub">{view.field.farmer} · {view.stage.replace(/_/g, ' ')} · day {view.das}</div>
        </div>
        <button className="x" onClick={() => select(null)} aria-label={t(lang, 'close')}>×</button>
      </div>

      <div className={`verdict v-${view.level.toLowerCase()}`}>
        <LevelIcon level={view.level} size={22} />
        <span className="verdict-word">{levelWord(view.level, lang)}</span>
        <span className="verdict-code">{view.level}</span>
      </div>

      <p className="card-line">
        {t(lang, 'canopyLine')} <b>{view.min_canopy_c} °C</b>{mode === 'tonight' ? <> at <b>{hhmm(view.trace ? view.trace.reduce((a, b) => (b.canopy_c < a.canopy_c ? b : a)).time : null)}</b></> : null}; {t(lang, 'hurtBelow')} <b>{view.danger_c} °C</b>.
      </p>
      <p className="card-line muted">
        {view.field.water === 'tubewell' ? 'Tube-well' : view.field.water === 'canal' ? (view.field.canal_turn_tonight ? 'Canal turn tonight' : 'Canal, no turn tonight') : 'Rain-fed'}
        {riskStart ? <> · {t(lang, 'firstRisk')} {riskStart}{view.act_before ? <> · {t(lang, 'actBefore')} {hhmm(view.act_before)}</> : null}</> : null}
      </p>

      <details className="why">
        <summary>{t(lang, 'why')}</summary>
        <ul>
          {view.reasons.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
        <p className="muted small">Watch ≤ {view.watch_c} °C · Danger ≤ {view.danger_c} °C · provisional</p>
      </details>

      {isGreen ? (
        <div className="quiet-box">🌾 {t(lang, 'quietField')}</div>
      ) : (
        <button className="btn primary wide" onClick={onSend}>{t(lang, 'sendAdvisory')} →</button>
      )}
      <button className="linkbtn" onClick={onHood}>{t(lang, 'underHood')} →</button>
    </aside>
  );
}

/* ------------------------------ phone simulator ------------------------------ */

function speakHindi(text: string, onEnd: () => void): boolean {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'hi-IN';
  u.rate = 0.92;
  const v = synth.getVoices().find((x) => x.lang.toLowerCase().startsWith('hi'));
  if (v) u.voice = v;
  u.onend = onEnd;
  u.onerror = onEnd;
  synth.speak(u);
  return true;
}

export function PhoneSim({ advisory, view }: { advisory: Advisory; view: FieldView | null }) {
  const { setPhone, lang } = useStore();
  const [playing, setPlaying] = useState(false);
  const [voice, setVoice] = useState<'idle' | 'polly' | 'browser'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const crop = view ? CROPS[view.field.crop] : null;

  useEffect(() => {
    setPlaying(false);
    setVoice('idle');
    return () => {
      try { audioRef.current?.pause(); } catch { /* ignore */ }
      audioRef.current = null;
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    };
  }, [advisory.message_hi]);

  const play = async () => {
    if (playing) {
      try { audioRef.current?.pause(); } catch { /* ignore */ }
      audioRef.current = null;
      window.speechSynthesis?.cancel();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    if (API_ON) {
      // Live path: Lambda -> Amazon Polly (hi-IN). If Polly is unavailable, browser TTS speaks instead.
      const v = await liveVoice(advisory.message_hi);
      if (v) {
        setVoice('polly');
        const a = new Audio(`data:${v.mime || 'audio/mpeg'};base64,${v.audio_base64}`);
        audioRef.current = a;
        a.onended = () => setPlaying(false);
        a.onerror = () => { setVoice('browser'); if (!speakHindi(advisory.message_hi, () => setPlaying(false))) setPlaying(false); };
        try {
          await a.play();
          return;
        } catch { /* autoplay blocked or decode error -> browser voice below */ }
      }
    }
    setVoice('browser');
    const ok = speakHindi(advisory.message_hi, () => setPlaying(false));
    if (!ok) setTimeout(() => setPlaying(false), 1600);
  };
  const srcLine = advisory.source === 'agent'
    ? (API_ON ? 'Strands agent on Amazon Bedrock (guard passed)' : 'Strands agent (guard passed)')
    : advisory.guard === 'blocked'
      ? 'fixed template (agent message blocked by guard)'
      : API_ON ? 'fixed template (Bedrock unavailable this time)' : 'fixed template (agent not wired in this offline demo)';
  const voiceLine = voice === 'polly'
    ? 'Amazon Polly, LIVE'
    : API_ON ? 'browser TTS, SIMULATED (fallback when Polly is unavailable)' : 'browser TTS, SIMULATED (Amazon Polly when the API is wired)';

  return (
    <div className="phone" role="dialog" aria-label="Simulated phone">
      <div className="phone-bar">
        <span className="phone-title"><img src="/logo.svg" alt="" /> पाला · Pala</span>
        <span className="pill pill-sim">SIMULATED delivery</span>
        <button className="x" onClick={() => setPhone(false)} aria-label={t(lang, 'close')}>×</button>
      </div>
      <div className="phone-body">
        <div className="phone-to">{view?.field.farmer ?? '—'}{crop ? ` · ${crop.hi} (${crop.en})` : ''}</div>
        <p className="phone-msg" lang="hi">{advisory.message_hi}</p>
        <div className="phone-actions">
          {advisory.action_ids.map((id) => (
            <span key={id} className="chip">{PLAYBOOK[id]?.en ?? id}</span>
          ))}
        </div>
        <div className="phone-foot">
          <button className="btn primary" onClick={play}>
            {playing ? `■ ${lang === 'en' ? 'Stop' : 'रोकें'}` : `▶ ${t(lang, 'play')}`}
          </button>
          <div className={`wave ${playing ? 'on' : ''}`} aria-hidden="true">
            {Array.from({ length: 14 }).map((_, i) => <i key={i} style={{ animationDelay: `${i * 0.07}s` }} />)}
          </div>
        </div>
        <div className="phone-src muted small">
          Source: {srcLine} · Guard: {advisory.guard} · Voice: {voiceLine}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ under the hood ------------------------------ */

export function UnderTheHood({ view, fc, tmNight }: { view: FieldView | null; fc: Forecast; tmNight: HindcastNight | null }) {
  const { setHood, lang } = useStore();
  const [guard, setGuard] = useState<ReturnType<typeof guardSelfTest> | null>(null);

  const trace = view?.trace ?? null;
  return (
    <aside className="hood" aria-label="Under the hood">
      <div className="hood-head">
        <strong>{t(lang, 'underHood')}</strong>
        <button className="x" onClick={() => setHood(false)} aria-label={t(lang, 'close')}>×</button>
      </div>
      <div className="hood-body">
        <section>
          <h4>Data sources</h4>
          <ul className="kv">
            <li><span>Forecast</span><b>{DATA_LABELS.forecast}</b> · Open-Meteo, saved {fmtFetched(fc.fetched_at)}</li>
            <li><span>Farmers &amp; fields</span><b>{DATA_LABELS.farmers}</b> · demo seed, expanded deterministically</li>
            <li><span>Model</span><b>engine v0.1</b> · deterministic, no LLM in risk</li>
            <li><span>Labels</span>CACHED = saved real call · SCENARIO = slider what-if · HINDCAST = ERA5 replay · SIMULATED = phone/voice</li>
          </ul>
        </section>

        <section>
          <h4>Engine constants <span className="pill pill-prov">PROVISIONAL</span></h4>
          <p className="mono small">max_depression = {MODEL.max_depression_c} °C · wind_mixing = {MODEL.wind_mixing_kmh} km/h · rh_ref = {MODEL.rh_ref}% · rh_span = {MODEL.rh_span}%</p>
          <p className="small muted">canopy = air − max_depression × clear × (0.3 + 0.7·calm) × (0.5 + 0.5·dry). Worst hour of 18:00–08:00 decides the level.</p>
        </section>

        {view ? (
          <section>
            <h4>{CROPS[view.field.crop].en} · {view.stage.replace(/_/g, ' ')} <span className="muted small">({view.field.id})</span></h4>
            {trace ? (
              <table className="trace">
                <thead><tr><th>IST</th><th>air</th><th>−dep</th><th>canopy</th><th /></tr></thead>
                <tbody>
                  {trace.map((p) => (
                    <tr key={p.time} className={`tr-${p.level.toLowerCase()}`}>
                      <td>{hhmm(p.time)}</td><td>{p.air_c.toFixed(1)}</td><td>{p.depression_c.toFixed(2)}</td><td><b>{p.canopy_c.toFixed(1)}</b></td>
                      <td><LevelIcon level={p.level} size={12} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="small">Hindcast night for assumed sowing dates: stage {view.stage.replace(/_/g, ' ')} · min canopy {view.min_canopy_c} °C · {view.level} · Pala would {view.alert ? 'alert' : 'stay silent'} ({view.why}). No hourly trace in the ERA5 replay.</p>
            )}
            <ul className="reasons">{view.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          </section>
        ) : (
          <section><p className="small muted">{t(lang, 'pickField')}</p></section>
        )}

        {tmNight ? (
          <section>
            <h4>Hindcast note</h4>
            <p className="small">{t(lang, 'hindcastNote')}</p>
          </section>
        ) : null}

        <section>
          <h4>Guard test <span className="pill pill-sim">adversarial</span></h4>
          <p className="small muted">Feeds an agent-style message that contains a chemical dose. The guard must block it and fall back to the fixed template.</p>
          <button className="btn" onClick={() => setGuard(guardSelfTest())}>{t(lang, 'testGuard')}</button>
          {guard ? (
            <div className="guard-out">
              <div className="guard-in"><span className="muted small">Sample message</span><p lang="hi">“{guard.sample}”</p></div>
              <div className="guard-verdict">⛔ {guard.blocked.guard === 'blocked' ? t(lang, 'guardBlocked') : t(lang, 'guardPassed')}</div>
              <ul className="reasons">{guard.blocked.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              <div className="guard-in"><span className="muted small">What the farmer gets instead (template)</span><p lang="hi">{guard.blocked.message_hi}</p></div>
              <div className="small muted">Guard result: {guard.blocked.guard} · source: {guard.blocked.source} · actions: {guard.blocked.action_ids.join(', ')}</div>
            </div>
          ) : null}
        </section>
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
  const { select, selectedId } = useStore();
  return (
    <div className="lite" role="list">
      {views.map((v) => {
        const tp = v.trace ? v.trace[Math.min(hourIndex, v.trace.length - 1)] : null;
        const level = tp ? tp.level : v.level;
        const canopy = tp ? tp.canopy_c : v.min_canopy_c;
        const frost = Math.max(0, Math.min(1, ((v.watch_c + 1) - canopy) / ((v.watch_c + 1) - (v.danger_c - 1))));
        const bg = mixHex(CROPS[v.field.crop].color, '#D9F1FF', frost * 0.82);
        const border = level === 'RED' ? '#FF4F7B' : level === 'AMBER' ? '#EAC73E' : '#3CC4A8';
        return (
          <button
            key={v.field.id}
            role="listitem"
            className={`lite-tile ${selectedId === v.field.id ? 'sel' : ''}`}
            style={{ background: bg, borderColor: border }}
            onClick={() => select(v.field.id)}
          >
            <span className="lite-crop">{CROPS[v.field.crop].hi}</span>
            <span className="lite-farmer">{v.field.farmer}</span>
            <span className="lite-badge"><LevelIcon level={level} size={13} /> {canopy.toFixed(1)}°</span>
          </button>
        );
      })}
    </div>
  );
}
