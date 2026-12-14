/**
 * The shapes the resolvers return, as the Custom UI screens read them.
 * Copied verbatim from the UI Kit screens (src/frontend/margin.tsx,
 * register.tsx, sample.tsx); until those files are deleted the copies must match.
 */
import type { PlantMap } from "../../src/frontend/plantMapSvg";
import type { GaugeCheck } from "../../src/frontend/gauge";
import type { Source, Status } from "../../src/frontend/look";

export type { PlantMap, Source, Status };

// ---- Issue panel and issue context (margin.tsx) ----

export interface Assessment {
  status: Status;
  allowed: boolean;
  headline: string;
  limits: { checkId: string; name: string; value: number; limit: number; unit: string; exceeded: boolean; carriedBy?: string }[];
  checks: { checkId: string; status: Status; arithmetic: string[]; notes: string[]; estimate: boolean; formulaVersion: string; maths?: Maths }[];
  engineVersion: string;
  computedAt: string;
  /** The approved changes this one was checked together with (B7, backend/core/together.ts); absent when there were none. */
  together?: string[];
}

export interface EquipmentOption {
  tag: string;
  kind: string;
  label: string;
  current: Record<string, string>;
}

export type Proposal = Record<string, string | undefined>;

export interface MathsValue {
  name: string;
  value: string;
  unit: string;
  source?: Source;
  ref?: string;
}

/** One check redone by hand: backend/core/maths.ts. */
export interface Maths {
  formula: string;
  inputs: MathsValue[];
  results: MathsValue[];
  citations: string[];
}

export interface LimitLine {
  checkId: string;
  name: string;
  value: number;
  limit: number;
  unit: string;
  exceeded: boolean;
  carriedBy?: string;
}

export interface HistoryRow {
  id: string;
  at: string;
  surface: string;
  accountId?: string;
  transition?: { from?: string; to?: string };
  status: Status;
  allowed: boolean;
  headline: string;
  change: string;
  changeHash: string;
  plantHash: string;
  engineVersion: string;
  formulas: string;
  limits: LimitLine[];
  checks: { checkId: string; status: Status; estimate: boolean; arithmetic: string[] }[];
}

export interface Notice {
  appearance: "error" | "warning";
  title: string;
  text: string;
}

export interface PackageRef {
  url: string;
  title: string;
  at: string;
  wroteAs: "user" | "app";
  verdict: string;
  version?: number;
  warnings?: string[];
}

export interface PackageResult extends PackageRef {
  outcome?: "created" | "updated" | "unchanged";
  version?: number;
  fallbackReason?: string;
  warnings?: string[];
  error?: string;
}

export interface ClockFlag {
  at: string;
  line: string;
  stillOverdue: boolean;
}

export interface PanelData {
  mocPackage?: PackageRef | null;
  clock?: ClockFlag | null;
  equipment?: EquipmentOption[];
  proposal?: Proposal | null;
  assessment?: Assessment | null;
  map?: PlantMap | null;
  next?: string;
  notice?: Notice;
  approvedAt?: string;
  history?: HistoryRow[];
  warnings?: string[];
  error?: string;
}

export interface ReplayResult {
  error?: string;
  recorded?: Status;
  reproduced?: boolean;
  differences?: string[];
  replayed?: { status: Status; allowed: boolean };
  today?: { status: Status; allowed: boolean; headline: string };
  todayMatches?: boolean;
  plantChangedSince?: boolean;
}

export interface GraphItem {
  key: string;
  summary: string;
  type: string;
  status: string;
  url: string;
  date?: string;
  why: ("linked" | "names-tag")[];
}

export interface GraphPage {
  title: string;
  url: string;
  kind: "confluence-page" | "remote-link";
  relationship?: string;
  updated?: string;
}

export interface GraphHistory {
  tag?: string;
  incidents?: GraphItem[];
  changes?: GraphItem[];
  pages?: GraphPage[];
  failed?: { query: string; message: string }[];
  truncated?: boolean;
  error?: string;
}

// ---- Plant explorer (backend/core/explorer.ts) ----

export type ExplorerFilter = "all" | "open" | "refused" | "overdue";
export type Approval = "approved" | "edited" | "plant-changed" | "not-approved" | "unknown";

export interface ExplorerRow {
  key: string;
  summary: string;
  url: string;
  status: string;
  open: boolean;
  tag: string | null;
  changeType: "permanent" | "temporary" | null;
  expiry: string | null;
  verdict: { status: Status; allowed: boolean; headline: string } | null;
  approval: Approval;
  approvedAt?: string;
  movedBack?: boolean;
  refused: boolean;
  overdue: boolean;
  clock?: string;
  flagged?: { at: string; line: string };
  /** The limit the verdict is read by, with what its check said; null when it compared nothing with a limit. */
  governing: (LimitLine & { check?: GaugeCheck }) | null;
  /** The pressure path the panel draws for this change; null when there is none to draw. */
  map: PlantMap | null;
}

export interface ExplorerPage {
  project: string;
  rows: ExplorerRow[];
  counts: Record<ExplorerFilter, number>;
  warnings: string[];
  computedAt: string;
  clock: { at: string; checked: number; overdue: number } | null;
}

// ---- Register admin page (backend/register.ts) ----

export interface RegisterError {
  line: number;
  message: string;
}
export interface RegisterDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: number;
}
export interface RegisterState {
  status: "ready" | "importing";
  count?: number;
  at: string;
  by?: string;
  how: "seed" | "import";
}
export interface ImportRecord {
  id: string;
  at: string;
  by?: string;
  outcome: "imported" | "failed";
  error?: string;
  oldHash?: string;
  newHash: string;
  count: number;
  diff: RegisterDiff;
}
export interface RegisterStatus {
  source: "bundled" | "sql";
  count?: number;
  state?: RegisterState;
  error?: string;
  imports?: ImportRecord[];
  importsError?: string;
  counts?: { items: number; values: number; byKind: Record<string, number> };
}
export interface ValueChange {
  tag: string;
  field: string;
  was: number | string | null;
  now: number | string | null;
  unit: string;
  /** The unit `was` is in, only when the import restates the value in another unit. */
  wasUnit?: string;
}
export interface RegisterCheck {
  errors: RegisterError[];
  count?: number;
  diff?: RegisterDiff;
  suspect?: string[];
  outOfRange?: string[];
  dropped?: string[];
  valueDiff?: ValueChange[];
  currentError?: string;
  canImport: boolean;
}
export interface RegisterImport {
  errors: RegisterError[];
  state?: RegisterState;
  historyError?: string;
}
export interface RegisterExport {
  csv?: string;
  error?: string;
}

// ---- Sample data controls (backend/sample.ts) ----

export interface SampleItem {
  slot: string;
  key: string;
  summary: string;
}
export interface SetupStatus {
  at: string;
  running?: boolean;
  projectKey?: string;
  notes: string[];
  failed: string[];
  seconds?: number;
}
export interface SampleStatus {
  projectKey: string;
  ours: boolean;
  items: SampleItem[];
  removedAt?: string;
  setup?: SetupStatus;
  setupError?: string;
}
export interface SampleRemoved {
  projectKey: string;
  deleted: SampleItem[];
  gone: SampleItem[];
  kept: (SampleItem & { reason: string })[];
  error?: string;
}
