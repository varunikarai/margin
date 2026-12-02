/**
 * The two demo changes the gate runs on. Same edit, two pumps: P-101 feeds
 * E-101 (design 10.0 barg), P-102 feeds E-102 (design 16.0 barg).
 */

export interface DemoChange {
  slot: string;
  summary: string;
  description: string;
  change: Record<string, unknown>;
}

export const DEMO_CHANGES: DemoChange[] = [
  {
    slot: "change-1",
    summary: "P-101: replace impeller 240 mm → 260 mm",
    description:
      "Increase P-101 throughput by fitting a 260 mm impeller (currently 240 mm). Margin checks the change against the design limits of the equipment downstream.",
    change: { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm" } } },
  },
  {
    slot: "change-2",
    summary: "P-102: replace impeller 240 mm → 260 mm",
    description:
      "Same impeller change on P-102, which feeds E-102 (design 16 barg). Margin checks the change against the design limits of the equipment downstream.",
    change: { assetTag: "P-102", type: "permanent", newSpec: { impellerDiameter: { value: 260, unit: "mm" } } },
  },
];
