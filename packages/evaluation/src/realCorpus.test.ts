import { describe, expect, it } from "vitest";

import { validateCreatorGroupedSplits } from "./index";
import {
  REAL_DOODLE_CORPUS,
  runRealCorpusEvaluation,
  verifyRealCorpusArtifacts,
  verifyRealCorpusRigIntegrity,
} from "./realCorpus";

const REAL_CORPUS_TEST_TIMEOUT_MS = 15_000;

describe("licensed real-doodle corpus", () => {
  it("keeps stable source bytes and creator-grouped calibration and held-out splits", async () => {
    await expect(verifyRealCorpusArtifacts()).resolves.toBeUndefined();
    expect(REAL_DOODLE_CORPUS.artifacts).toHaveLength(3);
    expect(
      REAL_DOODLE_CORPUS.artifacts.map(({ creatorGroupId, split }) => ({ creatorGroupId, split })),
    ).toEqual([
      { creatorGroupId: "william-robinson-2004-09-05", split: "calibration" },
      { creatorGroupId: "william-robinson-2004-09-05", split: "calibration" },
      { creatorGroupId: "eden-tooth-fairy-2010-01-16", split: "held-out" },
    ]);
  });

  it("rejects one creator group crossing evaluation splits", () => {
    const first = REAL_DOODLE_CORPUS.artifacts[0];
    const second = REAL_DOODLE_CORPUS.artifacts[1];
    if (first === undefined || second === undefined) {
      throw new Error("The William Robinson corpus pair is required");
    }
    expect(() =>
      validateCreatorGroupedSplits({
        label: "invalid split",
        candidateLabel: "test",
        pckThreshold: 0.1,
        artifacts: [first, { ...second, split: "held-out" }],
        observations: [],
      }),
    ).toThrow(/creator group .* spans calibration and held-out/iu);
  });

  it(
    "builds valid native contour rigs for every licensed corpus artifact",
    async () => {
      const evidence = await verifyRealCorpusRigIntegrity();

      expect(
        evidence.map(({ artifactId, width, height }) => ({ artifactId, width, height })),
      ).toEqual(
        REAL_DOODLE_CORPUS.artifacts.map((artifact) => ({
          artifactId: artifact.id,
          width: artifact.image.width,
          height: artifact.image.height,
        })),
      );
      expect(
        evidence.every(({ vertexCount, triangleCount }) => vertexCount > 3 && triangleCount > 1),
      ).toBe(true);
    },
    REAL_CORPUS_TEST_TIMEOUT_MS,
  );

  it(
    "evaluates the local heuristic against manual joints and face labels",
    async () => {
      const report = await runRealCorpusEvaluation();

      expect(report).toMatchObject({
        reportKind: "real-corpus",
        provenance: "licensed-real-artwork",
        modelPerformanceClaim: false,
        artifactCount: 3,
        creatorGroupCount: 2,
      });
      expect(report.metrics).toMatchObject({
        sampleCount: 3,
        pckThreshold: 0.1,
        referenceJointCount: 45,
        faceReferenceCount: 9,
      });
      expect(report.bySplit.map(({ split, metrics }) => [split, metrics.sampleCount])).toEqual([
        ["calibration", 2],
        ["held-out", 1],
      ]);
      expect(report.metrics.jointPck).toBeGreaterThanOrEqual(0);
      expect(report.metrics.jointPck).toBeLessThanOrEqual(1);
      expect(report.metrics.facePrecision).toBeGreaterThanOrEqual(0);
      expect(report.metrics.facePrecision).toBeLessThanOrEqual(1);
      expect(report.metrics.faceRecall).toBeGreaterThanOrEqual(0);
      expect(report.metrics.faceRecall).toBeLessThanOrEqual(1);
      expect(report.metrics.templateFallbackRates.map(({ jointName }) => jointName)).toContain(
        "head",
      );
    },
    REAL_CORPUS_TEST_TIMEOUT_MS,
  );
});
