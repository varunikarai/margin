/**
 * Plant data for the checks.
 *
 * The demo plant bundled from `demo-plant/plant.json`. Checks never read it
 * directly: every surface gets its plant from `getPlant()` in
 * `backend/plantSource.ts`, which returns this file or, with
 * MARGIN_PLANT_SOURCE=sql, the Forge SQL register (seeded from this file).
 */

import type { Equipment } from "@margin/engine";
import plantJson from "../../../../demo-plant/plant.json" with { type: "json" };

interface PlantFile {
  plant: string;
  items: Equipment[];
}

const PLANT = plantJson as unknown as PlantFile;

export function loadPlant(): Equipment[] {
  return PLANT.items;
}

export function plantName(): string {
  return PLANT.plant;
}
