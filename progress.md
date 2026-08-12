Original prompt: if face is configured, character should blink at random intervals

## Progress

- Confirmed that configured face features are stored as mesh vertex regions and rendered through the existing source-only Pixi deformation seam.
- Defined blinking as applying to any configured left-eye or right-eye region; mouth-only and unconfigured rigs remain unchanged.
- Planned seeded, varied timing from the immutable source hash so normal playback feels organic while deterministic browser renders remain reproducible.
- Added a bounded eight-blink seeded cycle, close/hold/open easing, and eye-region-only deformation in the Pixi render path.
- Blink time now runs independently from the selected motion clock; deterministic render time still overrides both for stable tests.
- Exposed face configuration, blink level, and the seeded schedule through local renderer diagnostics for browser-operable verification.
- Added desktop Chrome acceptance that pauses body motion, samples an open frame and blink peak, and retains the closed-frame evidence.
- The first capture proved the legacy 7×9 mesh could schedule a blink but could not localize it to eye pixels. Increased support density to 25×25 and bound each automatic face control to its four nearest support vertices so the two eyes have separate local geometry without pulling in the hairline.

## Verification

- Focused renderer and automatic-rig tests pass (22/22).
- Focused blink acceptance passes in both headless and headed desktop Chrome with body motion paused.
- Magnified open/closed captures confirm both original blue eye marks close while the hair, head outline, and mouth remain intact.
- The web-game client completed a deterministic render without console errors.
- `make checkall` passes: format, lint, type-check, 115 unit tests, build, and 42 browser tests with 30 intentional device skips.
