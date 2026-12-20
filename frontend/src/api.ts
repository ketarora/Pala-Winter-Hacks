/**
 * Optional live path to the AWS backend (API Gateway HTTP API -> Lambda).
 * Set VITE_API_BASE at build time (for example https://abc123.execute-api.ap-south-1.amazonaws.com).
 * When it is not set the app runs offline: fixed template + browser TTS, labelled SIMULATED.
 * Every call falls back to the offline path on error, so the demo never breaks.
 */
import type { Advisory } from './guard';

const RAW = (((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE) ?? '').trim().replace(/\/+$/, '');

export const API_BASE = RAW;
export const API_ON = RAW.length > 0;

async function post<T>(path: string, body: unknown, timeoutMs: number): Promise<T | null> {
  if (!API_ON) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface AdvisoryRequest {
  village_id: string;
  field_id: string;
  assessment: { level: string; crop: string; stage: string; first_risk_hour: string | null };
  field: { farmer: string; crop: string; crop_hi: string; water: string | null; canal_turn_tonight: boolean | null };
}

/** POST /api/advisory -> Strands agent message validated by the guard, or the fixed template. null = use the offline path. */
export async function liveAdvisory(req: AdvisoryRequest): Promise<Advisory | null> {
  const d = await post<Advisory & { source?: string; guard?: string }>('/api/advisory', req, 22000);
  if (!d || typeof d.message_hi !== 'string' || !d.message_hi || !Array.isArray(d.action_ids)) return null;
  return {
    source: d.source === 'agent' ? 'agent' : 'template_fallback',
    action_ids: d.action_ids,
    message_hi: d.message_hi,
    guard: d.guard === 'blocked' ? 'blocked' : 'passed',
    problems: Array.isArray(d.problems) ? d.problems : [],
  };
}

export interface LiveVoice { audio_base64: string; mime: string; voice: string; label: string }

/** POST /api/voice -> Amazon Polly mp3 as base64. null = use browser TTS. */
export async function liveVoice(text: string): Promise<LiveVoice | null> {
  const d = await post<LiveVoice>('/api/voice', { text_hi: text }, 15000);
  if (!d || d.label !== 'LIVE' || typeof d.audio_base64 !== 'string' || !d.audio_base64) return null;
  return d;
}
