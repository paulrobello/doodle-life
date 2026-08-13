import { describe, expect, it } from "vitest";

import { SYNTHETIC_BASELINE_RUN, SYNTHETIC_FIXTURES } from "./fixtures";
import { buildEvaluationReport, serializeEvaluationReport } from "./index";
import {
  computeFacePrecisionRecall,
  computeIntegrityQualityMetrics,
  computeJointPck,
  computeTemplateFallbackRates,
  createBinaryMask,
} from "./metrics";

describe("binary-mask integrity metrics", () => {
  it("measures holes and source traceability without an inferred acceptance threshold", () => {
    const reference = createBinaryMask(3, 3, [1, 1, 1, 1, 0, 1, 1, 1, 1]);
    const filledHole = createBinaryMask(3, 3, [1, 1, 1, 1, 1, 1, 1, 1, 1]);

    expect(computeIntegrityQualityMetrics(reference, filledHole, filledHole, reference)).toEqual({
      foregroundRecall: 1,
      intersectionOverUnion: 8 / 9,
      holePreservation: 0,
      disconnectedComponentPreservation: 1,
      displayedPixelSourceTraceability: 8 / 9,
    });
  });

  it("gives equal weight to disconnected foreground components", () => {
    const reference = createBinaryMask(5, 1, [1, 0, 0, 0, 1]);
    const missingMark = createBinaryMask(5, 1, [1, 0, 0, 0, 0]);

    const metrics = computeIntegrityQualityMetrics(
      reference,
      missingMark,
      missingMark,
      missingMark,
    );

    expect(metrics.foregroundRecall).toBe(0.5);
    expect(metrics.intersectionOverUnion).toBe(0.5);
    expect(metrics.disconnectedComponentPreservation).toBe(0.5);
    expect(metrics.displayedPixelSourceTraceability).toBe(1);
  });

  it("rejects malformed and dimensionally incompatible masks", () => {
    expect(() => createBinaryMask(2, 2, [1, 0, 1])).toThrow(/does not match/u);
    expect(() => createBinaryMask(1, 1, [2])).toThrow(/only 0 and 1/u);

    const onePixel = createBinaryMask(1, 1, [1]);
    const twoPixels = createBinaryMask(2, 1, [1, 1]);
    expect(() => computeIntegrityQualityMetrics(onePixel, twoPixels, onePixel, onePixel)).toThrow(
      /dimensions/u,
    );
  });
});

describe("structural detection metrics", () => {
  it("computes PCK from Euclidean joint error normalized by character height", () => {
    expect(
      computeJointPck(
        [
          { name: "head", x: 0, y: 0 },
          { name: "left-hand", x: 0, y: 100 },
        ],
        [
          { name: "head", x: 6, y: 8, source: "measured" },
          { name: "left-hand", x: 20, y: 100, source: "template-fallback" },
        ],
        100,
        0.1,
      ),
    ).toEqual({
      pckThreshold: 0.1,
      correctJointCount: 1,
      referenceJointCount: 2,
      jointPck: 0.5,
    });
  });

  it("reports template fallback rates per joint", () => {
    expect(
      computeTemplateFallbackRates([
        {
          joints: [
            { name: "head", x: 0, y: 0, source: "measured" },
            { name: "left-hand", x: 0, y: 0, source: "template-fallback" },
          ],
          faceLabels: [],
        },
        {
          joints: [{ name: "head", x: 0, y: 0, source: "template-fallback" }],
          faceLabels: [],
        },
      ]),
    ).toEqual([
      {
        jointName: "head",
        fallbackCount: 1,
        predictionCount: 2,
        templateFallbackRate: 0.5,
      },
      {
        jointName: "left-hand",
        fallbackCount: 1,
        predictionCount: 1,
        templateFallbackRate: 1,
      },
    ]);
  });

  it("uses vacuous truth for empty face prediction and reference sets", () => {
    expect(computeFacePrecisionRecall([], [])).toMatchObject({
      facePrecision: 1,
      faceRecall: 1,
    });
    expect(computeFacePrecisionRecall(["mouth"], [])).toMatchObject({
      facePrecision: 1,
      faceRecall: 0,
    });
    expect(computeFacePrecisionRecall([], ["mouth"])).toMatchObject({
      facePrecision: 0,
      faceRecall: 1,
    });
    expect(
      computeFacePrecisionRecall(["left-eye", "right-eye", "mouth"], ["left-eye", "mouth"]),
    ).toMatchObject({ facePrecision: 1, faceRecall: 2 / 3 });
  });
});

describe("synthetic evaluation baseline", () => {
  it("contains exactly the five required hand-authored categories", () => {
    expect(SYNTHETIC_FIXTURES.map((fixture) => fixture.category)).toEqual([
      "thin-limbs",
      "hollow-figures",
      "intentional-holes",
      "disconnected-marks",
      "limb-overlap",
    ]);
    expect(
      SYNTHETIC_FIXTURES.every(
        (fixture) =>
          fixture.provenance.kind === "synthetic-hand-authored" &&
          fixture.provenance.modelOutput === false,
      ),
    ).toBe(true);
  });

  it("aggregates quality, acceptance, latency, and memory by category and device", () => {
    const report = buildEvaluationReport(SYNTHETIC_BASELINE_RUN);

    expect(report.fixtureCount).toBe(5);
    expect(report.deviceProfileCount).toBe(2);
    expect(report.metrics.sampleCount).toBe(10);
    expect(report.metrics.noCorrectionAcceptanceRate).toBe(0.4);
    expect(report.byCategory).toHaveLength(5);
    expect(report.byCategory.every((entry) => entry.metrics.sampleCount === 2)).toBe(true);
    expect(report.byDeviceProfile.map((entry) => entry.metrics)).toMatchObject([
      { sampleCount: 5, meanLatencyMs: 10, maxPeakMemoryMiB: 48 },
      { sampleCount: 5, meanLatencyMs: 20, maxPeakMemoryMiB: 60 },
    ]);
    expect(report.modelPerformanceClaim).toBe(false);
    expect(report.disclaimer).toMatch(/not real model or device performance/u);
  });

  it("serializes stable JSON independently of observation order", () => {
    const report = buildEvaluationReport(SYNTHETIC_BASELINE_RUN);
    const reversedReport = buildEvaluationReport({
      ...SYNTHETIC_BASELINE_RUN,
      observations: [...SYNTHETIC_BASELINE_RUN.observations].reverse(),
    });

    expect(serializeEvaluationReport(reversedReport)).toBe(serializeEvaluationReport(report));
    expect(JSON.parse(serializeEvaluationReport(report))).toMatchObject({
      reportKind: "synthetic-baseline",
      provenance: "synthetic-hand-authored",
      modelPerformanceClaim: false,
    });
  });
});
