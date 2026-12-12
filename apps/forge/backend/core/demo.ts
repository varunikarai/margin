/**
 * The demo changes seeded on install: eight realistic requests on the demo
 * plant, each landing on a different outcome, so a reviewer sees the engine
 * decide rather than one scripted path. P-101 feeds E-101 (design 10.0 barg),
 * P-102 feeds E-102 (design 16.0 barg). L-101, the cooling-water line to
 * E-101 (design 10.0 barg), gets valves that can close it in full of liquid.
 * Changes 4 and 8 each pass alone and exceed E-101 together, so whichever is
 * approved second is refused (core/together.ts). Expected verdicts are pinned
 * in test/demo.test.ts.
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
  {
    slot: "change-3",
    summary: "P-101: replacement impeller from a new supplier (240 mm, same spec)",
    description:
      "Logged as like-for-like: a 240 mm impeller from a different supplier. Margin checks whether every design-relevant value matches the specification.",
    change: {
      assetTag: "P-101",
      type: "permanent",
      newSpec: { impellerDiameter: { value: 240, unit: "mm" }, supplier: "Acme Pumps" },
    },
  },
  {
    slot: "change-4",
    summary: "P-101: 260 mm impeller, vendor curve attached (shutoff head 100 m)",
    description:
      "The P-101 impeller change again, now with the vendor's curve for the 260 mm impeller (shutoff head 100 m) instead of an estimate.",
    change: {
      assetTag: "P-101",
      type: "permanent",
      newSpec: {
        impellerDiameter: { value: 260, unit: "mm" },
        shutoffHead: { value: 100, unit: "m", source: "VENDOR", ref: "vendor curve, 260 mm impeller" },
      },
    },
  },
  {
    slot: "change-5",
    summary: "E-101: temporary hose bypass (approved until 2026-12-01)",
    description:
      "A temporary bypass around E-101 approved for a limited period. Margin checks whether the change is still inside the time it was approved for.",
    change: {
      assetTag: "E-101",
      type: "temporary",
      expiry: "2026-12-01",
      newSpec: { notes: "temporary hose bypass around E-101" },
    },
  },
  {
    slot: "change-6",
    summary: "P-101: replace impeller 240 mm → 245 mm",
    description:
      "A smaller step on P-101. With no vendor curve for 245 mm, the shutoff head is an estimate, and the result lands close to E-101's design pressure.",
    change: { assetTag: "P-101", type: "permanent", newSpec: { impellerDiameter: { value: 245, unit: "mm" } } },
  },
  {
    slot: "change-7",
    summary: "L-101: isolation valves added at both ends",
    description:
      "Isolation valves at both ends of L-101, the cooling-water line to E-101, so the line can be closed in while full of water. Margin checks the pressure the trapped water would reach as it warms against the line's design pressure.",
    change: { assetTag: "L-101", type: "permanent", newSpec: { canBeBlockedIn: true } },
  },
  {
    slot: "change-8",
    summary: "P-101: raise suction pressure 1.5 → 1.9 barg",
    description:
      "The feed vessel upstream of P-101 will run at a higher pressure, so the pump's suction rises from 1.5 to 1.9 barg. Alone it stays below E-101's design pressure. Together with the 260 mm impeller on its vendor curve it does not: approve that one first, and Margin refuses this one.",
    change: { assetTag: "P-101", type: "permanent", newSpec: { suctionPressureMax: { value: 1.9, unit: "barg" } } },
  },
];
