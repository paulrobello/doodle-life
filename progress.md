Original prompt: joints are still off

## Progress

- Reproduced the reported character in the exact pre-reveal Joints flow and confirmed that the artwork and skeleton overlay share one coordinate space.
- Isolated the remaining defect to `inferJointPoints`: shoulders, hips, head, knees, and feet were mask-derived, while elbows and hands still used generic template coordinates.
- Added horizontal arm tracing through the visible mask. Each side now follows the source stroke from its inferred shoulder, places the elbow halfway along that trace, and places the hand at the visible endpoint or branch junction.
- Retained the existing deterministic fallbacks when a supported arm trace cannot be established and bumped the pose heuristic artifact version to v5.
- Added focused asymmetric-arm coverage, an exact headed Chrome source-pixel assertion, and a deterministic Joints confirmation screenshot.

## Verification

- Focused automatic-rig tests pass: 13/13.
- The exact automatic asymmetric-arm Joints flow passes in headed desktop Chrome with zero manual corrections; all four elbow and hand anchors touch their original source strokes.
- The deterministic Joints screenshot confirms the reported hand dots moved from blank space below the arms to the drawn endpoints.
- `make checkall` passes with exit code 0: format, lint, type-check, 116 unit tests, build, and 44 browser tests with 34 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.
- After the squash merge, the exact headed arm-joint check passed against the supervised main server on port 4221, and the authenticated `https://doodle.pardev.net` tunnel loaded that server successfully.
