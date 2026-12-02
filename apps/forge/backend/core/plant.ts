/**
 * Plant data for the checks.
 *
 * For now the app reads the demo plant bundled from `demo-plant/plant.json`.
 * The Forge SQL equipment register (seeded from the same file) replaces this
 * module's source later; callers only ever see `loadPlant()`.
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
