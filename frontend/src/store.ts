import { create } from 'zustand';
import type { Advisory } from './guard';
import type { Lang } from './i18n';

export type Mode = 'tonight' | 'history';

interface State {
  villageId: string;
  deltaC: number;
  clearCalm: boolean;
  hourIndex: number; // 0..14 -> 18:00..08:00
  selectedId: string | null;
  lang: Lang;
  mode: Mode;
  tmDate: string;
  hoodOpen: boolean;
  phoneOpen: boolean;
  advisory: Advisory | null;
  phoneFieldId: string | null;
  packet: { fieldId: string; house: number; key: number } | null;
  lite: boolean;
  preset: number;

  setVillage: (id: string) => void;
  setDeltaC: (v: number) => void;
  setClearCalm: (v: boolean) => void;
  setHour: (i: number) => void;
  select: (id: string | null) => void;
  setLang: (l: Lang) => void;
  setMode: (m: Mode) => void;
  setTmDate: (d: string) => void;
  setHood: (v: boolean) => void;
  setPhone: (v: boolean) => void;
  send: (advisory: Advisory, fieldId: string, house: number) => void;
  setLite: (v: boolean) => void;
  setPreset: (p: number) => void;
  resetTonight: () => void;
}

export const useStore = create<State>((set) => ({
  villageId: 'v-hisar',
  deltaC: 0,
  clearCalm: false,
  hourIndex: 6,
  selectedId: null,
  lang: 'en',
  mode: 'tonight',
  tmDate: '2006-01-08',
  hoodOpen: false,
  phoneOpen: false,
  advisory: null,
  phoneFieldId: null,
  packet: null,
  lite: false,
  preset: 1,

  setVillage: (id) => set({ villageId: id, selectedId: null, phoneOpen: false }),
  setDeltaC: (v) => set({ deltaC: v }),
  setClearCalm: (v) => set({ clearCalm: v }),
  setHour: (i) => set({ hourIndex: Math.max(0, Math.min(14, i)) }),
  select: (id) => set({ selectedId: id }),
  setLang: (l) => set({ lang: l }),
  setMode: (m) => set({ mode: m, selectedId: null, phoneOpen: false }),
  setTmDate: (d) => set({ tmDate: d, selectedId: null }),
  setHood: (v) => set({ hoodOpen: v }),
  setPhone: (v) => set({ phoneOpen: v }),
  send: (advisory, fieldId, house) => set((s) => ({ advisory, phoneFieldId: fieldId, phoneOpen: true, packet: { fieldId, house, key: (s.packet?.key ?? 0) + 1 } })),
  setLite: (v) => set({ lite: v }),
  setPreset: (p) => set({ preset: p }),
  resetTonight: () => set({ deltaC: 0, clearCalm: false, mode: 'tonight', hourIndex: 6 }),
}));
