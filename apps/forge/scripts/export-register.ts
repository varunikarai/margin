// Write demo-plant/register.csv from the bundled plant: the import template,
// and proof that the format carries the whole demo plant (see register-csv.test.ts).
import { writeFileSync } from "node:fs";
import { loadPlant } from "../backend/core/plant.ts";
import { writeRegister } from "../backend/core/registerCsv.ts";

const out = new URL("../../../demo-plant/register.csv", import.meta.url);
const plant = loadPlant();
writeFileSync(out, writeRegister(plant));
console.log(`wrote demo-plant/register.csv: ${plant.length} items`);
