import type {
  BinaryMask,
  DeviceProfile,
  EvaluationFixture,
  EvaluationObservation,
  SyntheticEvaluationRun,
} from "./contracts";
import { createBinaryMask } from "./metrics";

function mask(...rows: readonly string[]): BinaryMask {
  const width = rows[0]?.length ?? 0;
  if (rows.length === 0 || width === 0 || rows.some((row) => row.length !== width)) {
    throw new TypeError("Fixture mask rows must be non-empty and have equal widths");
  }

  const data = rows.flatMap((row) =>
    [...row].map((value) => {
      if (value === "#") return 1;
      if (value === ".") return 0;
      throw new TypeError(`Unsupported fixture mask character: ${value}`);
    }),
  );
  return createBinaryMask(width, rows.length, data);
}

const cases = [
  {
    fixture: {
      id: "synthetic-thin-limbs",
      label: "Synthetic thin-limb figure",
      category: "thin-limbs",
      provenance: {
        kind: "synthetic-hand-authored",
        description: "Hand-authored binary topology fixture; not artwork or model output.",
        modelOutput: false,
      },
      referenceMask: mask(
        "...#...",
        ".#####.",
        "...#...",
        "...#...",
        "..###..",
        "..#.#..",
        "..#.#..",
      ),
    },
    predictedMask: mask(
      "...#...",
      "..###..",
      "...#...",
      "...#...",
      "..###..",
      "..#.#..",
      "..#.#..",
    ),
    acceptedWithoutCorrection: false,
  },
  {
    fixture: {
      id: "synthetic-hollow-figure",
      label: "Synthetic hollow figure",
      category: "hollow-figures",
      provenance: {
        kind: "synthetic-hand-authored",
        description: "Hand-authored binary topology fixture; not artwork or model output.",
        modelOutput: false,
      },
      referenceMask: mask(
        ".#####.",
        ".#...#.",
        ".#...#.",
        ".#...#.",
        ".#####.",
        "..#.#..",
        "..#.#..",
      ),
    },
    predictedMask: mask(
      ".#####.",
      ".#...#.",
      ".#...#.",
      ".#...#.",
      ".#####.",
      "..#.#..",
      "..#.#..",
    ),
    acceptedWithoutCorrection: true,
  },
  {
    fixture: {
      id: "synthetic-intentional-holes",
      label: "Synthetic intentional holes",
      category: "intentional-holes",
      provenance: {
        kind: "synthetic-hand-authored",
        description: "Hand-authored binary topology fixture; not artwork or model output.",
        modelOutput: false,
      },
      referenceMask: mask(
        ".#####.",
        ".#####.",
        ".##.##.",
        ".#####.",
        ".##.##.",
        ".#####.",
        ".#####.",
      ),
    },
    predictedMask: mask(
      ".#####.",
      ".#####.",
      ".#####.",
      ".#####.",
      ".##.##.",
      ".#####.",
      ".#####.",
    ),
    acceptedWithoutCorrection: false,
  },
  {
    fixture: {
      id: "synthetic-disconnected-marks",
      label: "Synthetic disconnected marks",
      category: "disconnected-marks",
      provenance: {
        kind: "synthetic-hand-authored",
        description: "Hand-authored binary topology fixture; not artwork or model output.",
        modelOutput: false,
      },
      referenceMask: mask(
        "#.....#",
        "...#...",
        "..###..",
        ".#####.",
        "...#...",
        "..###..",
        "..#.#..",
      ),
    },
    predictedMask: mask(
      "#......",
      "...#...",
      "..###..",
      ".#####.",
      "...#...",
      "..###..",
      "..#.#..",
    ),
    acceptedWithoutCorrection: false,
  },
  {
    fixture: {
      id: "synthetic-limb-overlap",
      label: "Synthetic limb overlap",
      category: "limb-overlap",
      provenance: {
        kind: "synthetic-hand-authored",
        description: "Hand-authored binary topology fixture; not artwork or model output.",
        modelOutput: false,
      },
      referenceMask: mask(
        "...#...",
        "..###..",
        "#######",
        "..###..",
        "...#...",
        "..###..",
        "..#.#..",
      ),
    },
    predictedMask: mask(
      "...#...",
      "..###..",
      "#######",
      "..###..",
      "...#...",
      "..###..",
      "..#.#..",
    ),
    acceptedWithoutCorrection: true,
  },
] as const satisfies readonly {
  readonly fixture: EvaluationFixture;
  readonly predictedMask: BinaryMask;
  readonly acceptedWithoutCorrection: boolean;
}[];

export const SYNTHETIC_FIXTURES: readonly EvaluationFixture[] = cases.map(({ fixture }) => fixture);

export const SYNTHETIC_DEVICE_PROFILES = [
  {
    id: "synthetic-desktop-reference",
    label: "Synthetic desktop reference",
    deviceClass: "desktop",
    executionBackend: "wasm",
    performanceInputKind: "synthetic-placeholder",
  },
  {
    id: "synthetic-phone-reference",
    label: "Synthetic phone reference",
    deviceClass: "phone",
    executionBackend: "wasm",
    performanceInputKind: "synthetic-placeholder",
  },
] as const satisfies readonly DeviceProfile[];

export const SYNTHETIC_BASELINE_OBSERVATIONS: readonly EvaluationObservation[] = cases.flatMap(
  ({ fixture, predictedMask, acceptedWithoutCorrection }, index) =>
    SYNTHETIC_DEVICE_PROFILES.map((profile) => {
      const isDesktop = profile.deviceClass === "desktop";
      return {
        fixtureId: fixture.id,
        deviceProfileId: profile.id,
        candidateKind: "synthetic-hand-authored",
        predictedMask,
        displayedMask: predictedMask,
        sourceTraceableMask: fixture.referenceMask,
        acceptedWithoutCorrection,
        performance: {
          kind: "synthetic-placeholder",
          latencyMs: isDesktop ? 8 + index : 16 + index * 2,
          peakMemoryMiB: isDesktop ? 40 + index * 2 : 52 + index * 2,
        },
      } satisfies EvaluationObservation;
    }),
);

export const SYNTHETIC_BASELINE_RUN = {
  label: "Doodle Life synthetic evaluation baseline",
  provenance: "synthetic-hand-authored",
  modelPerformanceClaim: false,
  fixtures: SYNTHETIC_FIXTURES,
  deviceProfiles: SYNTHETIC_DEVICE_PROFILES,
  observations: SYNTHETIC_BASELINE_OBSERVATIONS,
} as const satisfies SyntheticEvaluationRun;
