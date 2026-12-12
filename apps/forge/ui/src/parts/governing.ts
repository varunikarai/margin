/**
 * The one limit a verdict is read by. This is backend/core/governing.ts's governingLimit, the
 * rule the explorer's rows already use, so the panel and the explorer can never pick a
 * different line: the first line over its limit (a refused one before one a relief valve
 * carries); with none over, the least headroom; null when nothing was compared with a limit.
 * The result carries its check's status and estimate flag, which gauge() needs.
 */
import { governingLimit } from "../../../backend/core/governing.ts";
import type { Assessment as EngineAssessment } from "../../../backend/core/verdict.ts";
import type { GaugeCheck } from "../../../src/frontend/gauge";
import type { Assessment, LimitLine } from "../types";

export type Governing = LimitLine & { check?: GaugeCheck };

export const governing = (a: Assessment): Governing | null => governingLimit(a as unknown as EngineAssessment);
