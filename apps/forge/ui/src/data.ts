/**
 * Every resolver call the screens make, typed, with no logic. The payloads are the ones the
 * UI Kit screens send today (margin.tsx, explorer.tsx, register.tsx, sample.tsx).
 */
import { invoke } from "@forge/bridge";
import type {
  ExplorerPage,
  GraphHistory,
  PackageResult,
  PanelData,
  Proposal,
  RegisterCheck,
  RegisterExport,
  RegisterImport,
  RegisterStatus,
  ReplayResult,
  SampleRemoved,
  SampleStatus,
} from "./types";

const call = <T>(key: string, payload?: Record<string, unknown>) => invoke(key, payload) as Promise<T>;

export const api = {
  getPanel: () => call<PanelData>("getPanel"),
  recheck: () => call<Partial<PanelData>>("recheck"),
  saveChange: (proposal: Proposal) => call<PanelData>("saveChange", { proposal }),
  writePackage: () => call<PackageResult>("writePackage"),
  replay: (id: string) => call<ReplayResult>("replay", { id }),
  equipmentHistory: (tag?: string) => call<GraphHistory>("equipmentHistory", { tag }),
  getExplorer: () => call<ExplorerPage | { error: string }>("getExplorer"),
  registerStatus: () => call<RegisterStatus>("registerStatus"),
  registerCheck: (csv: string) => call<RegisterCheck>("registerCheck", { csv }),
  registerImport: (csv: string) => call<RegisterImport>("registerImport", { csv }),
  registerExport: () => call<RegisterExport>("registerExport"),
  sampleStatus: () => call<SampleStatus>("sampleStatus"),
  removeSample: () => call<SampleRemoved>("removeSample", { confirm: "remove" }),
  recreateSample: () => call<{ queued: boolean; error?: string }>("recreateSample"),
};
