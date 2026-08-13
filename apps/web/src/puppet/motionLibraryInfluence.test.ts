import { createHash } from "node:crypto";

import type { RigArtifact } from "@doodle-life/rig-format";
import { HAND_AUTHORED_FIXTURE_RIG } from "@doodle-life/rig-format/fixture";
import { describe, expect, it, vi } from "vitest";

import { createCuratedMotionLibrary, type MotionLibraryBuildMeasurement } from "./motionLibrary";

const BASELINE_CLIP_HASHES = {
  idle: "cceeea0801a309ad6b735cd7fe642aeffbca2f7955b186c3fa3cc6026af68c3c",
  walk: "b607ad7b0b1beb2235604d80e9ce30c2391e3f4228e636b19772cdc0ef4313d3",
  run: "acc141710d645654616c0e68cb36481646363b0db11420c135d666f8d9b14e14",
  wave: "335c7b420edccc04b3188b824a44534683e0e761dd7c16ec0463c36b997e30f7",
  jump: "e56af4528dc3a4dce86b7476f9149ee1020d4967906f1fe71414defd682df7e4",
  "happy-dance": "144222c04226c36fde9f51b1ca9b623682d7dbb9a02bae42be49d17936eb7e22",
  surprise: "5d8920f2f9ddd570ceb4ee97e2805afa269f367cb2e3db6fec21ed27016f18e9",
  bow: "cfd7f4f14531914a146d44b5fc4f788eb81c1d913d27a35ff5da307d682abc21",
  sway: "8f37c00510a8f623172d54a19be9dbfa15098906774f10ed23a1e4a0d23c7b51",
  rest: "823755b1e43c13a36752953d211d219fb79a170b659d66433f817569d9f93953",
} as const;

const CORRECTED_FIXTURE_RIG = {
  ...HAND_AUTHORED_FIXTURE_RIG,
  provenance: {
    kind: "guardian-corrected",
    description: "Correction-to-reveal instrumentation fixture.",
  },
} satisfies RigArtifact;

describe("curated motion influence preparation", () => {
  it("preserves every pre-refactor curated clip byte for byte", () => {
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
