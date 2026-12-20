import type { Level, TracePoint } from './engine';
import type { VillageField } from './data';

export interface FieldView {
  field: VillageField;
  level: Level;
  stage: string;
  das: number;
  watch_c: number;
  danger_c: number;
  min_canopy_c: number;
  min_air_c: number;
  first_risk_hour: string | null;
  act_before: string | null;
  hours_below_watch: number;
  trace: TracePoint[] | null; // null in Time Machine mode (hindcast has no hourly trace)
  reasons: string[];
  alert: boolean;
  why: string;
}
