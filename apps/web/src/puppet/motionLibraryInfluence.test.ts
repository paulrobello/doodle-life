import { createHash } from "node:crypto";

import type { RigArtifact } from "@doodle-life/rig-format";
import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it, vi } from "vitest";

import { createCuratedMotionLibrary, type MotionLibraryBuildMeasurement } from "./motionLibrary";

const BASELINE_CLIP_HASHES = {
  idle: "33262520a5bd6e321dbbcece91c14aa3a2d000099d5752d5a127aaa51c838dd7",
  walk: "63e939946827279de31749d79d7e0980cf819bb62c71f35ae7cb508a6c838776",
  run: "a5c91dbcfeb554b5c9c9b1093df661c95c44db754a20b0f7dd593d5ec59b6f18",
  wave: "c0f3073dbc3cbf71a249f6473ab7dc172d761b471d47603feef28c5ebfa9aad2",
  jump: "2f14833f6cffc8da8ffdc213c8875ec9d794a03ad9c279df2db5e1b2208e5086",
  "happy-dance": "b99becf6cc532cf66191df8b638e17b99829a5bf3480b8cd93125094472e71c1",
  surprise: "d7a88b757faefe6b5ac51097cd8ab666b14f98a661431c92ff4ec305d23ce7da",
  bow: "3d647e17ea7e7a3bf4be6b1615199a499ec73eaa389049acb6b33a855997874d",
  sway: "dd265d021c42eafa9956a82539311a0659f770d791f50a3ca1da99481b9d9ddd",
  rest: "d30202295767ae096b532121be76c576812bb4be6cc4e3a86d32972e560976c3",
} as const;

const CORRECTED_FIXTURE_RIG = {
  ...HAND_AUTHORED_FIXTURE_RIG,
  provenance: {
    kind: "guardian-corrected",
    description: "Correction-to-reveal instrumentation fixture.",
  },
} satisfies RigArtifact;

describe("curated motion influence preparation", () => {
  it("preserves every nine-sample curated clip byte for byte", () => {
    const clips = createCuratedMotionLibrary(HAND_AUTHORED_FIXTURE_RIG);

    expect(
      Object.fromEntries(
        clips.map((clip) => [
          clip.id,
          createHash("sha256").update(JSON.stringify(clip)).digest("hex"),
        ]),
      ),
    ).toEqual(BASELINE_CLIP_HASHES);
  });

  it("measures one shared influence pass with a deterministic correction-to-reveal clock", () => {
    const now = vi.fn<() => number>().mockReturnValueOnce(100).mockReturnValueOnce(106.25);
    const measurements: MotionLibraryBuildMeasurement[] = [];

    createCuratedMotionLibrary(CORRECTED_FIXTURE_RIG, {
      now,
      record: (measurement) => measurements.push(measurement),
    });

    expect(now).toHaveBeenCalledTimes(2);
    expect(measurements).toEqual([
      {
        durationMs: 6.25,
        clipCount: 10,
        vertexCount: 13,
        vertexInfluencePassCount: 1,
        jointIndexCount: 11,
        preparedJointChainCount: 6,
        preparedJointSegmentCount: 6,
      },
    ]);
  });
});
