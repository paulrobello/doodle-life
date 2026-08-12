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

## Current report

- The latest supplied thin figure still placed its torso joint from the whole-artwork center when the drawn torso sat off-center, and Face opened with a 26 px brush instead of 12 px.
- Wave used fixed left/right screen zones to decide which mesh vertices belonged to an arm. A correct skeleton therefore could still leave a torso-labelled wedge of the arm in its rest pose.

## Current progress

- Added an off-center thin-stick fixture that fails if the torso and shoulders fall back to artwork-relative coordinates.
- Mesh triangle labels now follow the inferred joint chains, and motion vertices blend against the live skeleton chain rather than a single fixed body-group label.
- Added a regression proving the inner Wave arm lifts continuously instead of remaining at its rest position.
- Face brush size now initializes to exactly 12 px and is verified through its real slider and output.
- Headed Chrome passes the new Joints, Wave, and Face checks on isolated port 4222; the two new visual baselines were inspected directly.

## Current verification

- Focused rig and correction suites pass: 25/25 tests.
- Full headed Chrome passes: 48 browser paths, with 42 intentional device skips.
- `make checkall` passes with exit code 0: format, lint, type-check, 120 unit tests, production build, and the same 48 browser paths with 42 intentional skips.
- The Playwright server command now honors its configured port, so isolated worktree gates no longer target the canonical 4221 server accidentally.
