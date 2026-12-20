import { create } from 'zustand';
import type { Advisory } from './guard';
import type { Lang } from './i18n';

export type Mode = 'tonight' | 'history';
export type HoodTab = 'trace' | 'guard' | 'aws';

interface State {
  villageId: string;
  deltaC: number;
  clearCalm: boolean;
  hourIndex: number; // 0..14 -> 18:00..08:00
  playingNight: boolean;
  selectedId: string | null;
  lang: Lang;
  mode: Mode;
  tmDate: string;
  hoodOpen: boolean;
  hoodTab: HoodTab;
  phoneOpen: boolean;
  sending: boolean;
  advisory: Advisory | null;
  phoneFieldId: string | null;
  packet: { fieldId: string; house: number; key: number } | null;
  sentFieldIds: string[];
  lite: boolean;
  preset: number;
  showLabels: boolean;
  provenanceOpen: boolean;

  setVillage: (id: string) => void;
  setDeltaC: (v: number) => void;
  setClearCalm: (v: boolean) => void;
  setHour: (i: number) => void;
  setPlayingNight: (v: boolean) => void;
  select: (id: string | null) => void;
  setLang: (l: Lang) => void;
  setMode: (m: Mode) => void;
  setTmDate: (d: string) => void;
  setHood: (v: boolean, tab?: HoodTab) => void;
  setHoodTab: (tab: HoodTab) => void;
  setPhone: (v: boolean) => void;
  setSending: (v: boolean) => void;
  send: (advisory: Advisory, fieldId: string, house: number) => void;
  setLite: (v: boolean) => void;
  setPreset: (p: number) => void;
  setShowLabels: (v: boolean) => void;
  setProvenanceOpen: (v: boolean) => void;
  resetTonight: () => void;
}

export const useStore = create<State>((set) => ({
  villageId: 'v-hisar',
  deltaC: 0,
  clearCalm: false,
  hourIndex: 6, // 00:00 IST
  playingNight: false,
  selectedId: null,
  lang: 'en',
  mode: 'tonight',
  tmDate: '2006-01-08',
  hoodOpen: false,
  hoodTab: 'trace',
  phoneOpen: false,
  sending: false,
  advisory: null,
  phoneFieldId: null,
  packet: null,
  sentFieldIds: [],
  lite: false,
  preset: 1,
  showLabels: false,
  provenanceOpen: false,

  setVillage: (id) => set({ villageId: id, selectedId: null, phoneOpen: false, sentFieldIds: [], playingNight: false }),
  setDeltaC: (v) => set({ deltaC: v }),
  setClearCalm: (v) => set({ clearCalm: v }),
  setHour: (i) => set({ hourIndex: Math.max(0, Math.min(14, i)) }),
  setPlayingNight: (v) => set({ playingNight: v }),
  select: (id) => set({ selectedId: id, phoneOpen: false }),
  setLang: (l) => set({ lang: l }),
  setMode: (m) => set({ mode: m, selectedId: null, phoneOpen: false, playingNight: false }),
  setTmDate: (d) => set({ tmDate: d, selectedId: null, phoneOpen: false }),
  setHood: (v, tab) => set((s) => ({ hoodOpen: v, hoodTab: tab ?? s.hoodTab })),
  setHoodTab: (tab) => set({ hoodTab: tab }),
  setPhone: (v) => set({ phoneOpen: v }),
  setSending: (v) => set({ sending: v }),
  send: (advisory, fieldId, house) =>
    set((s) => ({
      sending: false,
      advisory,
      phoneFieldId: fieldId,
      phoneOpen: true,
      packet: { fieldId, house, key: (s.packet?.key ?? 0) + 1 },
      sentFieldIds: s.sentFieldIds.includes(fieldId) ? s.sentFieldIds : [...s.sentFieldIds, fieldId],
    })),
  setLite: (v) => set({ lite: v }),
  setPreset: (p) => set({ preset: p }),
  setShowLabels: (v) => set({ showLabels: v }),
  setProvenanceOpen: (v) => set({ provenanceOpen: v }),
  resetTonight: () => set({ deltaC: 0, clearCalm: false, mode: 'tonight', hourIndex: 6, playingNight: false }),
}));
