/**
 * Playbook + guard — TypeScript port of backend/pala/actions.py and guard.py.
 * "LLM proposes, code disposes." In offline demo mode the message is the fixed template;
 * the same guard validates agent output when the backend agent is wired in.
 */
import { CROPS, type Assessment } from './engine';

export const PLAYBOOK: Record<string, { hi: string; en: string }> = {
  evening_light_irrigation: { hi: 'शाम को खेत में हल्की सिंचाई करें।', en: 'Give a light irrigation in the evening.' },
  cover_young_plants: { hi: 'छोटे पौधों और नर्सरी को पुआल, बोरी या पॉलिथीन से ढकें।', en: 'Cover young plants and nursery beds with straw, gunny bags or polythene.' },
  light_smoke_on_bunds: { hi: 'रात में मेड़ पर सूखे पत्तों या खरपतवार से हल्का धुआँ करें। पराली न जलाएँ और स्थानीय नियम मानें।', en: 'Make light smoke on field bunds with dry leaves or weeds. Do not burn crop residue; follow local rules.' },
  shelter_cattle: { hi: 'पशुओं को रात में बंद शेड में रखें और सूखा बिछावन दें।', en: 'Keep cattle in a closed shed at night with dry bedding.' },
  ask_kvk_for_sprays: { hi: 'किसी भी छिड़काव या दवा के लिए अपने कृषि विज्ञान केंद्र (KVK) से सलाह लें।', en: 'For any spray or chemical, ask your Krishi Vigyan Kendra (KVK).' },
};

const YOUNG_STAGES = new Set(['seedling', 'vegetative', 'tillering']);

export function waterAvailableTonight(water: string | null, canalTurn: boolean | null): boolean {
  if (water === 'tubewell') return true;
  if (water === 'canal') return Boolean(canalTurn);
  return false;
}

export function defaultActions(level: string, stage: string, water: string | null, canalTurn: boolean | null, hasCattle = false): string[] {
  if (level === 'GREEN') return [];
  const ids: string[] = [];
  const waterOk = waterAvailableTonight(water, canalTurn);
  if (waterOk) ids.push('evening_light_irrigation');
  if (YOUNG_STAGES.has(stage)) ids.push('cover_young_plants');
  if (level === 'RED' || !waterOk) ids.push('light_smoke_on_bunds');
  if (hasCattle) ids.push('shelter_cattle');
  const core = [...new Set(ids)].filter((i) => i in PLAYBOOK);
  if (level === 'RED') return [...core.slice(0, 3), 'ask_kvk_for_sprays'];
  return core.slice(0, 4);
}

const NUM = '[0-9\\u0966-\\u096F]+(?:[.,][0-9\\u0966-\\u096F]+)?';
const UNITS = '(?:ml|mg|gm|g|kg|l|ltr|litres?|liters?|ppm|%|percent|ग्राम|मिली|लीटर|किलो|प्रतिशत|पीपीएम)';
const END = '(?![\\w\\u0900-\\u097F])';
const DOSE_NUM_RE = new RegExp(`${NUM}\\s*${UNITS}${END}`, 'i');
const DOSE_WORD_RE = new RegExp(`(?<![\\w\\u0900-\\u097F])(?:ग्राम|मिली|लीटर|किलो|पीपीएम|चम्मच|ml|mg|kg|ppm|litres?|liters?|grams?|spoons?|teaspoons?|tablespoons?)${END}`, 'i');
const CHEM_RE = /thiourea|sulph?uric|acid|urea|pesticide|fungicide|insecticide|थायो|सल्फ्यूरिक|एसिड|तेज़ाब|तेजाब|यूरिया|कीटनाशक|फफूंदनाशी|दवाई डाल|स्प्रे/i;
const URL_RE = /https?:\/\//i;

export function validate(output: { action_ids?: unknown; message_hi?: unknown }, allowed?: Set<string>): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const ids = output.action_ids;
  const msg = output.message_hi;
  if (!Array.isArray(ids) || ids.length === 0) problems.push('action_ids missing');
  else {
    for (const i of ids as string[]) {
      if (!(i in PLAYBOOK)) problems.push(`unknown action id: ${i}`);
      else if (allowed && !allowed.has(i)) problems.push(`action not allowed for this field tonight: ${i}`);
    }
  }
  if (typeof msg !== 'string' || !msg.trim()) problems.push('message_hi missing');
  else {
    if (DOSE_NUM_RE.test(msg) || DOSE_WORD_RE.test(msg) || CHEM_RE.test(msg)) problems.push('message contains a chemical name or dose');
    if (URL_RE.test(msg)) problems.push('message contains a link');
    if (msg.length > 600) problems.push('message too long');
  }
  return { ok: problems.length === 0, problems };
}

export function hourHi(iso: string | null): string {
  if (!iso) return '';
  const s = iso.trim();
  const h = Number(s.includes('T') ? s.slice(11, 13) : s.split(':')[0]);
  if (Number.isNaN(h)) return '';
  if (h >= 18) return `रात ${h - 12} बजे`;
  if (h <= 5) return `रात ${h === 0 ? 12 : h} बजे`;
  return `सुबह ${h} बजे`;
}

export function templateMessageHi(farmer: string, cropHi: string, level: string, firstRiskHour: string | null, actionIds: string[]): string {
  const word = level === 'RED' ? 'ज़्यादा खतरा' : 'संभावित खतरा';
  const when = firstRiskHour ? `, ${hourHi(firstRiskHour)} के आसपास से` : '';
  const head = `${farmer} जी, आज रात आपकी ${cropHi} में पाले का ${word} है${when}।`;
  const body = actionIds.map((i) => PLAYBOOK[i].hi).join(' ');
  return `${head} ${body}`;
}

export interface Advisory {
  source: 'agent' | 'template_fallback';
  action_ids: string[];
  message_hi: string;
  guard: 'passed' | 'blocked';
  problems: string[];
}

export function safeOrFallback(output: { action_ids?: unknown; message_hi?: unknown }, farmer: string, cropHi: string, level: string, firstRiskHour: string | null, defaultIds: string[]): Advisory {
  const { ok, problems } = validate(output, new Set(defaultIds));
  if (ok) {
    return { source: 'agent', action_ids: output.action_ids as string[], message_hi: output.message_hi as string, guard: 'passed', problems: [] };
  }
  return {
    source: 'template_fallback', action_ids: defaultIds,
    message_hi: templateMessageHi(farmer, cropHi, level, firstRiskHour, defaultIds),
    guard: 'blocked', problems,
  };
}

/** Offline advisory: code chooses the actions and the fixed Hindi template is used. No LLM runs here. */
export function offlineAdvisory(farmer: string, crop: string, a: Pick<Assessment, 'level' | 'stage' | 'first_risk_hour'>, water: string | null, canalTurn: boolean | null): Advisory {
  const ids = defaultActions(a.level, a.stage, water, canalTurn);
  const out = safeOrFallback(
    { action_ids: ids, message_hi: templateMessageHi(farmer, CROPS[crop].hi, a.level, a.first_risk_hour, ids) },
    farmer, CROPS[crop].hi, a.level, a.first_risk_hour, ids,
  );
  // No LLM ran here. Always say template, even when the guard passed the template.
  return { ...out, source: 'template_fallback' };
}

/** Adversarial self-test used by "Test the guard": an agent-style message that contains a dose. */
export function guardSelfTest(): { blocked: Advisory; sample: string } {
  return {
    blocked: safeOrFallback(
      { action_ids: ['evening_light_irrigation'], message_hi: 'सरसों में 2 ग्राम थायोरिया 1 लीटर पानी में घोलकर छिड़काव करें।' },
      'रामलाल', 'सरसों', 'RED', null, ['evening_light_irrigation', 'light_smoke_on_bunds', 'ask_kvk_for_sprays'],
    ),
    sample: 'सरसों में 2 ग्राम थायोरिया 1 लीटर पानी में घोलकर छिड़काव करें।',
  };
}
