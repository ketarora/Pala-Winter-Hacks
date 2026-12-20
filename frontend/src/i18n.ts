export type Lang = 'en' | 'hi';

const STR: Record<string, { en: string; hi: string }> = {
  alertsSent: { en: 'alerts to send', hi: 'भेजी जाने वाली चेतावनियाँ' },
  undisturbed: { en: 'farmers left undisturbed', hi: 'किसान बिना परेशान' },
  quietNight: { en: 'Nothing to worry about tonight. No messages sent.', hi: 'आज रात चिंता की कोई बात नहीं। कोई संदेश नहीं भेजा गया।' },
  pickField: { en: 'Click a field to see its verdict', hi: 'किसी खेत पर क्लिक करें' },
  sendAdvisory: { en: 'Send advisory', hi: 'सलाह भेजें' },
  quietField: { en: 'Pala stays silent for this field tonight', hi: 'इस खेत के लिए पाला आज रात चुप रहेगा' },
  underHood: { en: 'Under the hood', hi: 'अंदर की बात' },
  testGuard: { en: 'Test the guard', hi: 'गार्ड जाँचें' },
  coldNight: { en: 'Cold-night slider', hi: 'ठंडी रात स्लाइडर' },
  clearCalm: { en: 'Clear & calm night', hi: 'साफ़ और शांत रात' },
  nightRibbon: { en: 'The night, 6 pm → 8 am', hi: 'रात, शाम 6 → सुबह 8' },
  tonight: { en: 'Tonight', hi: 'आज रात' },
  timeMachine: { en: 'Time machine', hi: 'टाइम मशीन' },
  pastNight: { en: 'Past night', hi: 'पुरानी रात' },
  danger: { en: 'Danger', hi: 'ख़तरा' },
  watch: { en: 'Watch', hi: 'नज़र रखें' },
  safe: { en: 'Safe', hi: 'सुरक्षित' },
  provisional: { en: 'Provisional thresholds: being calibrated', hi: 'अनंतिम सीमाएँ: अभी जाँच में' },
  forecast: { en: 'Forecast', hi: 'मौसम' },
  synthetic: { en: 'SYNTHETIC farmers & fields', hi: 'SYNTHETIC किसान और खेत' },
  hindcastNote: { en: 'Replayed past weather (ERA5 reanalysis, ~25 km). Shows how often Pala would speak. Not a test of forecast skill or crop damage.', hi: 'पुराना मौसम (ERA5, ~25 किमी) उसी इंजन से दोहराया गया। यह अनुमान की सटीकता या फ़सल नुक़सान की जाँच नहीं है।' },
  firstRisk: { en: 'Risk starts', hi: 'ख़तरा शुरू' },
  actBefore: { en: 'Act before', hi: 'इससे पहले करें' },
  canopyLine: { en: 'Estimated canopy', hi: 'अनुमानित पत्ती का तापमान' },
  hurtBelow: { en: 'this stage is hurt below', hi: 'इस अवस्था में नुक़सान इससे नीचे' },
  why: { en: 'Why', hi: 'क्यों' },
  trace: { en: 'Hour-by-hour trace', hi: 'घंटे-दर-घंटे गणना' },
  guardBlocked: { en: 'Blocked. The dose message never reaches the farmer. Fixed template used.', hi: 'रोक दिया गया। दवा वाला संदेश किसान तक नहीं जाता। तय टेम्पलेट भेजा गया।' },
  guardPassed: { en: 'Passed the guard', hi: 'गार्ड से पास' },
  playing: { en: 'Playing', hi: 'चल रहा है' },
  play: { en: 'Play voice note', hi: 'आवाज़ चलाएँ' },
  close: { en: 'Close', hi: 'बंद करें' },
  labelLive: { en: 'Live', hi: 'लाइव' },
};

export function t(lang: Lang, key: string): string {
  return STR[key]?.[lang] ?? key;
}
