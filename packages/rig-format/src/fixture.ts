import {
  deepFreezeContract,
  MOTION_FORMAT_VERSION,
  type MotionClip,
  RIG_FORMAT_VERSION,
  type RigArtifact,
} from "./index";

export const HAND_AUTHORED_FIXTURE_SOURCE_HASH =
  "sha256:a3a1c2ec4db02debacf9cf1b935a6a77f742a9eaba99a36161028baf438b6fca" as const;

const ENCODED_ORIGINAL_TEXTURE_DATA_URI =
  "data:image/png;base64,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";
const ORIGINAL_TEXTURE_DATA_URI = ENCODED_ORIGINAL_TEXTURE_DATA_URI.replace(
  "BQyYGmMLeer",
  "BQyYGmLeer",
);

const VISUAL_MASK_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABgCAQAAAAHzLxjAAADkUlEQVRo3u1az0sbQRT+xihpFIqxqBWEWgi9FEqp9FIE68FzL73lT4gn/wj/n1KChx5qpUgvtlXxooHSi4KQ6EWotOb10NQkb+fHe7uzBiEfhOzb/Wa+b3beTGYnCwwxxN0EFalKe9TFHlWpeFvioBrZUaNbkJ/oaznHHk3kLd8iP1o5WiB4W9+9C7kZqAnkiYhq8jqNQr6IX2LyPXMlI44obsDbnLjiOyDp/5s8kNaq6QJdbhVMW0LTdIEOJRktPwNjgzbwW0a7Uzmwr+HK5FWgqmIYVqW13qWZ0FxhTUhdk8orMfBfw4GvBzoWBrkiAmKvCfObiMrmYrAGxswfCU0zE2oMEETyCgNUhmZybaMc1QCV0UBBYaCABgktiOSpqfgd+I9mJAsp5WNZyCAfw0JG+awWIsgHLRifPBqYytyHANBCxZwrDUSU91pwzAMOeekyI8mbUs0Ljr5v0rqw19cd5WUWnPJlWhIaWHLXkUEeoHmhgXl/PSnlARoXGhgP15VCHiAjNGBk9SUNBOmiiakZblKX0T8MkwOPj98DQRb3cMw5KmglGD06/QZmA/LArsBAH8dqoUenz4A567Ngm72+CQwwTsLCrDnzlKYZX6rQoiAHFi3lurkwE2wAzbgz9caeD1aJjoXENcWyHBA+IYufjNMYkCzOjaZS5R6RAU4ClBNdm/SbVEEDuur0BkI5IN9FSWlgLuN1Bm0SjuA6SBJu0KW7A/cjcVIbmGfxBsrYCHCiGnjK4m1zge0AJ6qBVyw+6nx8nJigIzbvlwAqsXNHmhpVo4AKiX0PY2zT86gJj5UOdF0wyeK6+deGeoAXzcAjFn9k3y5eNAPPWLzLvl28aAaWWNxg3y5eLNApy/fOH/ZUZOdP85EfYzKXPdcu2TXhX1a6LnjA4veOYxs3ioHHLP7kOLZxoxh4zuLvjmMbN4qBZRb/cBzbuDHgSzRfgsaSDww11xANQd4F0yyuB+JpiCA3UGHx50BcgQhyA/yRcz8QL0IEuYEVFv8MxCsQQbggCS867IuVeHeAvw9xzNc85hrHgTKZDDxk8aaFsxkok8nAExbvWDg7gTKZDLxk8aGFcxgokwW0xea5SQtnknG2JDVLRwEfA5YH0OSDq2QYpHuLZtf2/Gvaol3EKAY+KM97MCrkLeMFXuNNJ/riYHXPv8MWvqZqnA8EKtECrZJjF4TmaJUWqHQLb5YOMUQ8/AWzsLfbJTFzCQAAAABJRU5ErkJggg==";
const SUPPORT_MASK_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABgCAQAAAAHzLxjAAADPElEQVRo3u2avW4TQRSFz8RZRBqUNE6BFSFZaRAVFR1NWqS8BUXegNYSb8FTIKeJFAlXFBFNDAUSrUNc0SB+kvhSxElm156Zc+/u2ETylSzb63v3fJ6ZM7szNrCK+xnSkZ6M5C5G0pPOosS7ciLz40S6ucUhPYlHTzLKt+RY0nEsrVzfnpG/RsgCkGr8Ukc0L99VyItI48MxOPJDcdKsfEcpLyLcvLBGErw2UFtqgi0wMrTAiDmzIwFsvlp3V6kUtgtssZFOyQuwvmyAy2UD/GoO4Mwgf5YegjzAOwOApSYU+WZCHmG514L/4GqY636AmoqNEzEAbLkf8YS88wDwc9kt4FICXAuMjfLj9PfjAL4aAYg6AkAK7BgBdqQwVvry0jfMgjfRr4lQU74uQgPydRAakrciNChvQWhYXouQQV6DkEmeRcgozyBklk8hLEA+hrAg+RDCAuXnIyxUXkSkXwVoJ4gt3zIW7dlOaEdOVci5Uv482qmz8hGEvhSADJQAg8i48uRLd0RujO0ZqkPsuwsAQ2oavYsh4C6wj8OZT7Zd7B6z0gq3o1UOlC1wEHBXG6nwEDyzyJ4SYG+uwdPyHkLJq7KrBNj1am8QOPkpQmWqkC0lwFapupD+fHlymw6QAn9pfgB44C6YNB4A0C3Qkouy66AXp063QCMWZUoA6BZodO69AvieI1cDMMmRqwF4nCNXA/AiRy4/D6yB2Hj1ouWobuBb4FHg+B9lvhkgtPH6WZlvBngaOD5Q5psBQsNqoMy3hpwGLrtPAsdPufOyv5qFPVAgdNmlfMB2QWhMD91l8HaV8gELEBrTR9OHpsYEEBrTH6cPTY0JIDSmv0wfmhpLBD2wCchmHR9w2/VhD7TcJP5p6txcF4Q9MAHcpI4POICYB/xntk4NEPOA/8zWqQFiHvCf2TptxDwA1PMB4YL0KK/jA6YLoh4A6vmAAUh5oPqaqVUBpDxQfc3UqgBSHqi+Zmo1kfIAUMcHjAtC+wLeCA/7ILVNYP/xeugbLOKDRNgBjhLvySD+aoQNtNHFc7zEK+9oddyX37/HB3zCt/SuCr02BAABHt7CvHGlRpdneHsr+lt12lWsYrnxD1xewwks6EczAAAAAElFTkSuQmCC";

const REST_POSITIONS = [
  24, 6, 40, 6, 24, 26, 40, 26, 22, 30, 42, 30, 26, 56, 38, 56, 8, 48, 56, 48, 22, 90, 42, 90, 32,
  56,
] as const;

const WAVE_POSITIONS = [
  24, 6, 40, 6, 24, 26, 40, 26, 22, 30, 42, 30, 26, 56, 38, 56, 8, 48, 60, 24, 22, 90, 42, 90, 32,
  56,
] as const;

export const HAND_AUTHORED_FIXTURE_RIG = deepFreezeContract({
  rigFormatVersion: RIG_FORMAT_VERSION,
  sourceHash: HAND_AUTHORED_FIXTURE_SOURCE_HASH,
  provenance: {
    kind: "hand-authored-fixture",
    description:
      "Hand-authored renderer fixture; this is intentionally not computer-vision or model output.",
  },
  artifacts: {
    originalTexture: {
      id: "fixture-original-texture",
      role: "original-texture",
      uri: ORIGINAL_TEXTURE_DATA_URI,
      contentHash: HAND_AUTHORED_FIXTURE_SOURCE_HASH,
      mimeType: "image/png",
      width: 64,
      height: 96,
      immutable: true,
    },
    visualMask: {
      id: "fixture-visual-mask",
      role: "visual-mask",
      uri: VISUAL_MASK_DATA_URI,
      contentHash: "sha256:412cc77f3049f8bc0141d545a412faebec2ee2ad5434aecec18e864735bd93e4",
      mimeType: "image/png",
      width: 64,
      height: 96,
      immutable: true,
    },
    supportMask: {
      id: "fixture-support-mask",
      role: "support-mask",
      uri: SUPPORT_MASK_DATA_URI,
      contentHash: "sha256:a50614df0f6d886ad0b9f013e6692d09d8f2605cfea8e161c650654deaf525ba",
      mimeType: "image/png",
      width: 64,
      height: 96,
      immutable: true,
    },
  },
  mesh: {
    coordinateSpace: "source-pixels",
    restPositions: REST_POSITIONS,
    textureUVs: [
      0.375, 0.0625, 0.625, 0.0625, 0.375, 0.2708333333, 0.625, 0.2708333333, 0.34375, 0.3125,
      0.65625, 0.3125, 0.40625, 0.5833333333, 0.59375, 0.5833333333, 0.125, 0.5, 0.875, 0.5,
      0.34375, 0.9375, 0.65625, 0.9375, 0.5, 0.5833333333,
    ],
    triangleIndices: [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6, 4, 8, 6, 5, 9, 7, 6, 10, 12, 12, 11, 7],
    bodyGroupPerTriangle: [
      "head",
      "head",
      "torso",
      "torso",
      "left-arm",
      "right-arm",
      "left-leg",
      "right-leg",
    ],
    bodyGroupMembershipsPerVertex: [
      [{ bodyGroup: "head", weight: 1 }],
      [{ bodyGroup: "head", weight: 1 }],
      [{ bodyGroup: "head", weight: 1 }],
      [{ bodyGroup: "head", weight: 1 }],
      [
        { bodyGroup: "torso", weight: 0.6 },
        { bodyGroup: "left-arm", weight: 0.4 },
      ],
      [
        { bodyGroup: "torso", weight: 0.6 },
        { bodyGroup: "right-arm", weight: 0.4 },
      ],
      [
        { bodyGroup: "torso", weight: 0.5 },
        { bodyGroup: "left-leg", weight: 0.5 },
      ],
      [
        { bodyGroup: "torso", weight: 0.5 },
        { bodyGroup: "right-leg", weight: 0.5 },
      ],
      [{ bodyGroup: "left-arm", weight: 1 }],
      [{ bodyGroup: "right-arm", weight: 1 }],
      [{ bodyGroup: "left-leg", weight: 1 }],
      [{ bodyGroup: "right-leg", weight: 1 }],
      [
        { bodyGroup: "left-leg", weight: 0.5 },
        { bodyGroup: "right-leg", weight: 0.5 },
      ],
    ],
  },
  skeleton: {
    jointNames: [
      "pelvis",
      "torso",
      "head",
      "left-shoulder",
      "left-hand",
      "right-shoulder",
      "right-hand",
      "left-hip",
      "left-foot",
      "right-hip",
      "right-foot",
    ],
    parentIndices: [-1, 0, 1, 1, 3, 1, 5, 0, 7, 0, 9],
    restPositions: [
      32, 56, 32, 36, 32, 16, 24, 30, 8, 48, 40, 30, 56, 48, 26, 56, 22, 90, 38, 56, 42, 90,
    ],
    confidence: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    visibility: [
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
      "visible",
    ],
    enabledFlags: [true, true, true, true, true, true, true, true, true, true, true],
  },
  faceControlRegions: [
    {
      name: "mouth",
      vertexIndices: [0, 1, 2, 3],
      sourcePixelIndices: [
        1307, 1308, 1309, 1315, 1316, 1317, 1372, 1373, 1374, 1375, 1376, 1377, 1378, 1379, 1380,
        1438, 1439, 1440, 1441, 1442, 1504,
      ],
    },
  ],
  models: {
    detectorVersion: null,
    segmentationVersion: null,
    poseVersion: null,
  },
} satisfies RigArtifact);

export const HAND_AUTHORED_FIXTURE_TEXTURE_METADATA = deepFreezeContract({
  label: "Hand-authored fixture texture and masks; not model output",
  originalTexture: HAND_AUTHORED_FIXTURE_RIG.artifacts.originalTexture,
  visualMask: HAND_AUTHORED_FIXTURE_RIG.artifacts.visualMask,
  supportMask: HAND_AUTHORED_FIXTURE_RIG.artifacts.supportMask,
});

export const HAND_AUTHORED_WAVE_CLIP = deepFreezeContract({
  motionFormatVersion: MOTION_FORMAT_VERSION,
  id: "fixture-wave",
  name: "Fixture wave",
  provenance: {
    kind: "hand-authored-fixture",
    description:
      "Hand-authored deterministic vertex track; this is intentionally not model-generated motion.",
  },
  rigSourceHash: HAND_AUTHORED_FIXTURE_SOURCE_HASH,
  vertexCount: REST_POSITIONS.length / 2,
  durationMs: 1000,
  loop: true,
  projection: { kind: "orthographic-2d", coordinateSpace: "source-pixels" },
  frames: [
    { timeMs: 0, vertexPositions: REST_POSITIONS, rootTranslation: [0, 0] },
    { timeMs: 500, vertexPositions: WAVE_POSITIONS, rootTranslation: [0, 0] },
    { timeMs: 1000, vertexPositions: REST_POSITIONS, rootTranslation: [0, 0] },
  ],
  footContacts: [
    { jointName: "left-foot", startMs: 0, endMs: 1000 },
    { jointName: "right-foot", startMs: 0, endMs: 1000 },
  ],
  bodyGroupDepth: [
    { bodyGroup: "left-leg", depth: -20 },
    { bodyGroup: "right-leg", depth: -10 },
    { bodyGroup: "torso", depth: 0 },
    { bodyGroup: "head", depth: 10 },
    { bodyGroup: "left-arm", depth: 20 },
    { bodyGroup: "right-arm", depth: 30 },
  ],
} satisfies MotionClip);
