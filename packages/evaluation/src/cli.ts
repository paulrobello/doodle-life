#!/usr/bin/env bun

import { SYNTHETIC_BASELINE_RUN } from "./fixtures";
import { buildEvaluationReport, serializeEvaluationReport } from "./index";

console.log(serializeEvaluationReport(buildEvaluationReport(SYNTHETIC_BASELINE_RUN)));
