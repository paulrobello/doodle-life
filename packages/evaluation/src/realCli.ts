#!/usr/bin/env bun

import { serializeRealCorpusReport } from "./index";
import { runRealCorpusEvaluation } from "./realCorpus";

console.log(serializeRealCorpusReport(await runRealCorpusEvaluation()));
