Original prompt: it got worse, how is this passing your tests? another reference image for you

## Progress

- Confirmed the prior browser test was too weak: it checked only that elbows and hands touched dark source pixels, so a malformed torso hierarchy could pass.
- Added an outstretched hollow reference fixture matching the supplied anatomy: a long head-to-neck span, shoulders at the arm-to-torso branches, a centered pelvis, and separate leg attachments.
- Replaced fixed whole-character shoulder height with branch detection that requires both a long outward arm trace and continuing torso support below the candidate.
- Moved hip anchors from the lower torso outline to the narrow strokes where each leg actually emerges.
- Added exact joint-coordinate and parent-child hierarchy assertions plus a deterministic Joints confirmation screenshot.
- Matched the supplied reference overlay with thin blue bones and small blue/gold markers while preserving the larger invisible touch and keyboard target around each joint.

## Verification

- Focused automatic-rig tests pass: 14/14.
- The exact outstretched reference flow passes two headed desktop Chrome checks: landmark/hierarchy assertions and the deterministic screenshot.
- `make checkall` passes with exit code 0: format, lint, type-check, 117 unit tests, build, and 45 browser tests with 36 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.
- After the squash merge, the exact outstretched reference flow passed in headed Chrome against the supervised main server on port 4221.
