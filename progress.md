Original prompt: it got worse, how is this passing your tests? another reference image for you

## Uploaded foot split correction — 2026-08-13

- Replayed the supplied private `doodle-test.png` through the upload-only raster path. The prior result found 13 of 15 joints; Right Knee and Right Foot were template fallbacks even though the right leg and horizontal foot were clear.
- The lower-limb row tracker followed a short center fragment when the tapered torso split beside the true right leg. It now preserves side identity at multi-run splits, so the left tracker follows the outer-left run and the right tracker follows the outer-right run.
- A synthetic tapered-torso regression reproduces the ambiguous split without committing the private artwork. It checks measured hips, knees, and feet, exact joint proximity, immutable source bytes, and an unchanged source hash.
- Headed desktop Chrome replay of the exact private PNG reports 15 of 15 found with zero template fallbacks. The inspected Joints and reveal captures place the right knee at `(305, 508)` and the right heel at `(317, 563)` on the original dark strokes; no console errors occurred.
- The required headed web-game client rendered the source-only fixture cleanly with no console-error artifact. `make checkall` passes with exit code 0 on isolated port 4251: format, lint, type-check, 207 unit tests, production build, and 144 browser paths with 72 passed and 72 intentional skips. The tracked Playwright configuration remains on canonical port 4221.

## Direct export and visible correction entry — 2026-08-13

- Local project export now downloads immediately and produces byte-stable project bundles without an adult check. Privacy diagnostics and PRD 0.3 distinguish this local download from future outward sharing or publishing.
- Removed the arithmetic challenge from the site. Destructive local actions retain a plain, accessible confirmation with Cancel and Continue controls.
- **Fix character** now owns the correction area's accessibility target and, when opened, scrolls and focuses the rendered editor. Reduced-motion users get an immediate jump instead of smooth scrolling.
- Headed Chrome on desktop, tablet, and phone verified that the correction heading, change count, tabs, and first correction controls land visibly in the viewport; all three captures were inspected.
- `make checkall` passes with exit code 0 on isolated port 4251: format, lint, type-check, 206 unit tests, production build, and 144 browser paths with 72 passed and 72 intentional skips. The tracked Playwright configuration remains canonical port 4221.

## Wave body and head isolation — 2026-08-13

- Replayed the supplied private in-app project and measured the saved mesh/runtime seam: 1,444 head-only vertices and 256 torso-only vertices inherited terminal arm-joint influence from soft memberships outside their actual triangle ownership.
- Skeletal skinning now intersects soft memberships with each vertex's adjacent triangle groups and renormalizes the remaining weights. Real shoulder-seam vertices can still blend, while head-only and torso-only cells cannot follow a waving arm.
- A generic connected-head regression failed before the fix with 0.875 left-arm influence on a head-only vertex and now requires zero; the supplied project measures zero terminal-arm influence across every head-only and torso-only vertex.
- Headed desktop Chrome imported the private project at a deterministic Wave phase; the inspected WebGL capture keeps the head and torso stable while the intended arm moves. The private export and capture were not added to the repository.
- The one affected automatic-stick Wave baseline was inspected and refreshed: the prior expected image visibly pulled the head toward the arm, while the accepted image keeps it upright.
- `make checkall` passes with exit code 0 on isolated port 4251: format, lint, type-check, 207 unit tests, production build, and 141 browser paths with 69 passed and 72 intentional skips. The tracked Playwright configuration remains canonical port 4221.

## Detection and animation improvement plan complete — 2026-08-13

- Implemented and squash-merged all 22 numbered items from `plan.md`; the board has no open Doodle Life plan cards.
- Detection now uses binary masks, component-selected bounds, honest per-joint fallback confidence, bounded analysis resolution, stronger face classification, drawn-stroke connectivity, upload mask skeletons, explicit no-separated-leg rigs, and silhouette-constrained Delaunay meshes with soft memberships.
- Animation now uses reusable frame buffers, prepared influences, smoother cross-fades and blink timing, fixed layer depths, versioned joint-angle clips, forward kinematics, geodesic linear-blend skinning, two-bone foot locking, continuous root accumulation, and affine face-layer binding.
- The licensed real-doodle evaluation path measures joint PCK, fallback rates, and face precision/recall while keeping the original synthetic report contract intact.
- The final primary `make checkall` passed with exit code 0: format, lint, all TypeScript packages, 203 unit tests, production build, and 67 browser tests with 68 intentional device-scope skips.
- Headed Chrome verified corrected and saved/reloaded Bow and Surprise alignment. Blink changed 237 intended eye pixels and Talk changed 488 intended mouth pixels, with zero changed pixels outside their source-authored face layers.
- The visible-pixel contract remains `originalTexture × visualMask`; accepted source bytes and hashes stay immutable, and `supportMask` remains topology-only.
- The tracked Playwright configuration remains on canonical port 4221; no external access, deployment, push, or tunnel state changed.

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

## Earlier report

- The latest supplied thin figure still placed its torso joint from the whole-artwork center when the drawn torso sat off-center, and Face opened with a 26 px brush instead of 12 px.
- Wave used fixed left/right screen zones to decide which mesh vertices belonged to an arm. A correct skeleton therefore could still leave a torso-labelled wedge of the arm in its rest pose.

## Earlier follow-up progress

- Added an off-center thin-stick fixture that fails if the torso and shoulders fall back to artwork-relative coordinates.
- Mesh triangle labels now follow the inferred joint chains, and motion vertices blend against the live skeleton chain rather than a single fixed body-group label.
- Added a regression proving the inner Wave arm lifts continuously instead of remaining at its rest position.
- Face brush size now initializes to exactly 12 px and is verified through its real slider and output.
- Headed Chrome passes the new Joints, Wave, and Face checks on isolated port 4222; the two new visual baselines were inspected directly.

## Earlier follow-up verification

- Focused rig and correction suites pass: 25/25 tests.
- Full headed Chrome passes: 48 browser paths, with 42 intentional device skips.
- `make checkall` passes with exit code 0: format, lint, type-check, 120 unit tests, production build, and the same 48 browser paths with 42 intentional skips.
- The Playwright server command now honors its configured port, so isolated worktree gates no longer target the canonical 4221 server accidentally.

## Face locality and studio audio

- Reproduced the face-locality gap in code: eye and mouth labels selected mesh vertices, but every source pixel attached to adjacent triangles moved with them.
- Added red acceptance for source-pixel face layers, exact automatic feature-pixel ownership, mouth-only Talk rendering, and main-studio play/pause/replay controls.
- Automatic face regions now retain the selected source pixel indices, and the renderer partitions those pixels into independent source-only layers before deforming them.
- Blink and Talk now animate transparent layers containing only the selected original eye or mouth pixels; neighboring face, hair, and outline pixels remain on the undeformed base texture.
- The main studio plays, pauses, and replays the saved local voice take, and its technical PixiJS/source-pixel badge is no longer shown.
- Focused source-canvas, rig, renderer, voice, and rig-format tests pass (60/60).
- Headed Chrome passes the full responsive suite: 42 browser paths with 30 intentional device skips. The exact Blink and Talk checks compare changed source-color coordinates and the main Talk screenshot was inspected directly.
- `make checkall` passes with exit code 0: format, lint, type-check, 122 unit tests, production build, and 49 browser paths with 44 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Blink contour and automatic Face map

- Reproduced the false-green Blink acceptance: the browser test compared only selected feature colors and did not inspect every changed canvas pixel.
- Replaced full-character face meshes with tight source-pixel sprites. Blink deforms only each tight eye layer while following the local head pose; Talk uses the same tight mouth layer.
- Added an all-pixel Blink regression that requires every changed pixel to stay within the detected eye contours and requires zero changed pixels below the open-eye bounds.
- Face edit now tints the exact active automatic left-eye, right-eye, and mouth source pixels and labels each control as Auto, Edited, or Not found.
- Headed Chrome passed the supplied reference for both Blink locality and the visible 3-of-3 automatic Face map before manual painting.
- The required web-game Playwright client produced a headed renderer screenshot that was inspected successfully. Its only console error was the pre-existing `/favicon.ico` 404, already tracked as separate favicon work.
- `make checkall` passes with exit code 0: format, lint, type-check, 123 unit tests, production build, and 50 browser paths with 46 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Filled-face classification and symmetric Blink

- Reproduced the reported Face-map failure with an opaque filled head: the old detector clipped candidates to rectangular target windows, so pieces of the outer outline and hair could be mistaken for eyes or mouth.
- Automatic face detection now scores complete connected components in head-local coordinates and assigns the full disconnected eye and mouth marks instead of clipped outline fragments.
- Blink now moves both the upper and lower eye pixels toward the detected eye midpoint; the eye midpoint remains fixed instead of pinning the lower edge and closing only downward.
- Unit coverage requires the two automatic eye regions to equal every blue eye pixel and the mouth region to equal every coral mouth pixel while excluding outline and hair colors.
- Headed Chrome verifies that the filled-face Face map tints only the two eyes and mouth, and that peak Blink reduces eye height around an unchanged midpoint without moving pixels below the eyes.

## Project icon set and PWA installation

- Generated an original text-free Doodle Life master icon using the existing coral, navy, cream, and gold visual language, then derived browser, Apple touch, and installable-app sizes from that source.
- Added a dedicated 16 px crop so the face, raised arms, and gold spark remain identifiable at browser-tab scale; 32 px retains the complete jumping character.
- Added a same-origin web app manifest with the required name, start URL, standalone display mode, theme/background colors, 192 px and 512 px icons, and a maskable 512 px icon.
- Headed Chrome parses the manifest without errors, validates each declared image dimension, loads the local favicon and Apple touch icon, and reports no failed resource requests. A persistent non-incognito Chrome profile reports zero installability errors.

## Wrist articulation

- Added terminal wrist rotation to the geometry-only motion pose so the right-hand source region turns around the detected right-hand joint during Wave.
- Wrist rotation fades in only near the end of the forearm, preserving attachment at the pivot and keeping the proximal arm outside the added angular deformation.
- Added a cross-shaped hand fixture matching the reported failure mode, with deterministic clockwise and counterclockwise Wave phases for geometry and headed-browser verification.
- The focused motion suite passes 19/19, including opposite-direction relative hand rotation and constant hand-to-wrist radius assertions.
- The exact cross-hand upload passed headed desktop Chrome; direct inspection of enlarged deterministic Wave frames confirmed that the hand changes angle while the gold wrist marker remains attached.
- The required live web-game client produced a clean renderer frame with no console-error artifact.
- `make checkall` passes: format, lint, type-check, 125 unit tests, production build, and 55 browser paths with 50 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Asymmetric joint attachment refinement

- Reproduced the latest auto-versus-corrected comparison with a sloped hollow torso, unequal arm attachments, and independently offset leg splits.
- Shoulder candidates now follow the nearby torso side below the arm before choosing the body-to-arm branch; hip anchors extrapolate each stable leg stroke back to its own body split.
- Sloped-side inference is enabled only when the lower torso proves that the character has separated sides. Thin-stick rigs retain their prior joint coordinates and Wave visual baselines.
- Added source-coordinate assertions for both shoulder and hip splits, midpoint checks for torso and pelvis centers, and a browser fixture that requires every key joint to remain within 10 px of the corrected reference.
- The exact fixture passes in headed Chrome with `automatic-analysis` provenance and zero manual corrections; the rendered Joints overlay was inspected directly.
- `make checkall` passes with exit code 0: format, lint, type-check, 126 unit tests, production build, and 56 browser paths with 52 intentional device/screenshot skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Fused-stroke mouth locality

- Reproduced the reported false positive with a tall character whose head outline continues through the neck and both arms. The prior nearest-component score assigned an eye component to the mouth after the connected body stroke displaced the head-local targets.
- Automatic face detection now finds the head-to-neck contraction before building feature coordinates, and accepts only complete connected components contained inside the corresponding eye or mouth band. An oversized head, neck, or arm component is rejected instead of becoming a face control.
- Unit coverage requires every blue eye, green eye, and coral mouth pixel to be classified exactly while selecting zero dark outline, neck, arm, or gold hair pixels.
- Headed Chrome verifies the visible Face map with Mouth selected and samples the mouth, both eyes, hair, head, neck, and both arms. A separate recorded-voice path verifies Talk changes the mouth while all non-mouth feature coordinate sets remain identical.
- The focused automatic-rig suite passes 21/21 tests; the full unit suite passes 127/127. Seven existing and new Face, Blink, and Talk paths pass in headed desktop Chrome. The required web-game client produced a clean headed renderer frame with no console-error artifact.
- `make checkall` passes: format, lint, type-check, 127 unit tests, production build, and 111 browser paths with 54 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Rigid terminal-hand Wave deformation

- Reproduced the reported twist with an asymmetrical hand whose lower finger extends much farther from the wrist than its upper fork. The prior regression checked one nearby hand vertex and its wrist radius, so the longer finger could receive almost no rotation while that test still passed.
- Removed the radius-based wrist falloff that assigned different rotation angles to pixels in the same hand. Each terminal hand now receives one rotation from its dominant arm around the wrist; only the longitudinal forearm-side blend remains.
- Strengthened the motion regression to compare the short and long hand vertices in both Wave directions and to require both radii to remain constant.
- Replaced the browser test's image-inequality assertion with two deterministic pixel baselines for an asymmetrical hand at the clockwise and counterclockwise Wave phases.
- The focused puppet suite passes 21/21. The exact asymmetrical-hand flow passes in headed desktop Chrome, and both headed and headless captures were inspected with the full hand straight, the fork intact, and the gold wrist marker attached.
- The required web-game client produced a clean headed renderer capture with no console-error artifact.
- `make checkall` passes with exit code 0: format, lint, type-check, 127 unit tests, production build, and 111 browser paths with 54 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Purple automatic mouth map

- Confirmed the automatic mouth was detected, but the old pink tint blended into the coral source mouth and made the result look unclassified.
- Changed only the Mouth Face-edit color to purple (`#7c3aed`); left-eye blue and right-eye green remain unchanged, and the tint still renders on a derived correction canvas without mutating source artwork.
- Strengthened the fused-mouth browser regression to require automatic provenance, a positive source-pixel count, the purple swatch, the exact purple-over-coral pixel value, unchanged eye tint values, and unchanged head, hair, neck, and arm pixels.
- The responsive Face color contract passes on desktop, tablet, and phone. The exact fused-mouth flow passes in headed Chrome, and its screenshot was inspected with `3 of 3 found`, `Mouth Auto`, and a clearly purple mouth overlay.
- The required web-game client produced a clean headed renderer frame with no console-error artifact.
- `make checkall` passes with exit code 0: format, lint, type-check, 127 unit tests, production build, and 111 browser paths with 54 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Antialiased coral-mouth detection

- Reproduced the fresh-start failure on a browser-generated narrow-head doodle: the Face editor reported `2 of 3 found` even though the coral mouth was visibly isolated.
- Direct inspection of the live source canvas showed that low-contrast antialias fringe joined the mouth to the chin inside the foreground mask, producing one oversized head, neck, and arm component that the locality guard correctly rejected.
- Sparse opaque artwork now forms face-feature components only from pixels with strong contrast against the estimated paper color. Transparent artwork and filled-face classification retain their existing behavior.
- Unit coverage requires the mouth region to equal every coral mouth pixel while excluding a deliberately connected faint bridge. The fresh browser fixture requires `3 of 3 found`, automatic purple Mouth provenance, and no purple head, neck, or hair pixels.
- The same headed browser path records and plays a local voice take, verifies that Talk changes the mouth, and requires eye, hair, and outline coordinate sets to remain identical.
- The focused automatic-rig suite passes 22/22. Three exact Face and Talk regressions pass in headed desktop Chrome, and the Face overlay was inspected with only the coral mouth tinted purple. The required web-game client produced a clean headed renderer capture with no console-error artifact.
- `make checkall` passes with exit code 0: format, lint, type-check, 128 unit tests, production build, and 114 browser paths with 56 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Audio-following mouth movement and expressions

- Replaced the constant peak-driven Talk pose with playback-time sampling of the stored local amplitude envelope. Samples are linearly interpolated between analysis windows, normalized against the take peak, and noise-gated so quiet sections close the mouth instead of holding it open.
- Replaced rectangular mouth scaling with a small Pixi mesh over the exact detected mouth source-pixel layer. Talk opens that mesh while Neutral, Happy, and Frown curve it vertically; no new RGB pixels are generated and the base head, eyes, hair, outline outside the mouth, neck, and arms remain fixed.
- Added clearly separated **Preview motion** and **Mouth expression** controls in the focused voice workspace, plus Neutral, Happy, and Frown controls on the main studio. The mouth choice persists through local save/reload and legacy or imported scenes default safely to Neutral.
- Added deterministic unit coverage for envelope interpolation, silence gating, mouth opening/curvature, controls, and scene parsing. A new browser-generated fused-face path verifies Happy and Frown locality, saved-scene restoration, and more than two distinct mouth frames from alternating loud/quiet recorded audio while every non-mouth feature set stays unchanged.
- The exact expression, rhythmic Talk, fused-mouth, and antialiased-mouth regressions pass in headed desktop Chrome. The focused voice workspace still fits desktop, tablet, and phone in light and dark mode, and the Happy, Frown, rhythmic Talk, refreshed studio, and refreshed voice-workspace captures were inspected directly.
- The required headed web-game client selected Frown on the deterministic fixture, produced a renderer capture, and reported no console-error artifact.
- `make checkall` passes with exit code 0: format, lint, type-check, 132 unit tests, production build, and 117 browser paths with 58 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Box, Circle, and Fill drawing tools

- Added outlined Box and Circle tools that preview during a pointer drag and retain only their start and latest endpoint in the replayable drawing document.
- Added a four-way bounded Fill tool that deterministically replays over prior source marks, preserves transparent pixels outside the selected region, and participates in the existing one-step undo, redo, and clear history.
- Ink selection keeps Box, Circle, or Fill active; keyboard shortcuts are R for Box, O for Circle, and F for Fill alongside the existing brush and eraser shortcuts.
- Unit coverage verifies compact shape actions, shape undo/redo, closed-region fill, no diagonal leakage, and no-op fills. Headed Chrome verifies live drag previews, exact outline/fill pixels, touch input, unchanged scroll position, undo/redo, and handoff of the edited RGBA canvas into Frame confirmation on desktop, tablet, and phone.
- The required headed web-game client produced a drawing-canvas capture with no console-error artifact, and the exact desktop drawing-tools capture was inspected directly.
- `make checkall` passes with exit code 0: format, lint, type-check, 135 unit tests, production build, and 120 browser paths with 58 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Wave torso isolation

- Reproduced the reported body pull as a motion-ownership leak: vertices used only by torso triangles still inherited up to 0.81 px of vertical right-arm lift at the clockwise Wave phase.
- Limited each vertex's distance-based motion candidates to the body groups of its adjacent triangles. Vertices on the shoulder seam still blend torso and arm chains, while body-only cells no longer follow a nearby arm.
- Added a red-green regression for torso-only vertical stability and retained the corrected-shoulder, continuous-arm, and rigid-hand Wave checks.
- Focused motion verification passes 4/4. The deterministic headless baseline passes, and the headed automatic hollow-character capture was inspected with stable torso sides and pelvis while the raised arm remained continuous.
- The required headed web-game client produced a clean Wave renderer capture with the skeleton overlay and no console-error artifact.
- `make checkall` passes with exit code 0: format, lint, type-check, 136 unit tests, production build, and 120 browser paths with 58 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.

## Cyclic walk and run root motion

- Replaced the monotonic Walk and Run root ramps with periodic horizontal cycles that retain the prior 22% and 42% total travel spans while returning to the starting root position at each loop boundary.
- Added focused unit coverage for cyclic endpoints, retained travel, and equal root-motion steps across the wrap.
- Added an isolated deterministic Playwright regression that samples real Pixi canvas pixels at equal 16 ms steps immediately before, across, and after each loop boundary. Walk's wrap changed 16,400 pixels versus a 17,258-pixel ordinary envelope; Run changed 20,682 versus 21,598.
- The four headed Chrome boundary captures were inspected directly and remain centered and visually continuous.
- `make checkall` passes with exit code 0 after integration with planted-foot stabilization: format, lint, type-check, 140 unit tests, production build, and 123 browser paths with 60 intentional device skips. The gate used a temporary isolated port; the tracked Playwright configuration remains on canonical port 4221.

## Binary artwork masks

- Transparent artwork analysis now applies a named alpha threshold of 48 and emits only 0 or 255 mask bytes, matching the opaque-background analysis contract.
- Pixels below the threshold, including antialiased bridges and partial-alpha eraser residue, no longer become foreground. Source RGBA pixels and their content hash remain unchanged.
- Focused analysis and automatic-rig coverage pass 32/32, including the existing antialiased coral-mouth regression. The full unit suite passes 141/141.
- The antialiased-mouth flow passed in headed Chrome on isolated port 4228, and the Face overlay was inspected with all three features detected and only the mouth tinted purple. Headed thin-stick and hollow-figure captures retained their limbs, intentional holes, and joint placement; canonical headless baselines passed 9/9 without updates.
- `make checkall` passes with exit code 0: format, lint, type-check, 141 unit tests, production build, and 63 browser paths with 60 intentional device skips. The tracked Playwright configuration remains on canonical port 4221.

## Component-selected character bounds

- Artwork analysis now labels eight-connected foreground components and selects the largest as the character, plus nearby support components that are at least 2% of its area and within 10% of its larger bound.
- Character bounds and foreground count use only that selection. The full binary visual and support masks remain unchanged, so a discarded corner signature stays rendered and editable in Cutout without shifting automatic rig geometry.
- Focused analysis, confirmation, rig-normalization, and Wave regression coverage passes 40/40; a signed fixture produces the same normalized joints as its clean counterpart while retaining the signature in `visualMask`.
- The exact signed fixture passed headed Chrome on isolated port 4232. The Frame capture excluded the corner signature from its dotted character frame, while direct inspection of the Outline/Cutout canvas showed the same red signature still visible.
- `make checkall` passes with exit code 0: format, lint, type-check, 145 unit tests, production build, and 63 browser paths with 60 intentional device skips. The tracked Playwright configuration remains on canonical port 4221.

## In-app spiky-hair skeleton and face-map correction

- Replayed the supplied `.doodle.json` export through the current in-app source-stroke path. The prior rig used gold hair stroke 11 as the left arm, and its Mouth region contained 852 dark head pixels with zero coral pixels.
- Drawn arm inference now accepts raised hands while requiring each shoulder branch to be torso-side and requiring distinct left/right arm strokes with level shoulders. The supplied export resolves to the real arm strokes, left 3 and right 1.
- Face detection now uses a closed in-app head-outline stroke to constrain the head's horizontal span. An upraised arm can no longer widen and shift the face box toward a chin contour; the supplied Mouth region contains 629 coral pixels and zero dark or gold pixels.
- The canonical RGBA bytes, source hash, stroke order, point coordinates, and pressure values remain unchanged. The supplied private export and artwork were used only for local verification and were not added to the repository.
- Generic unit coverage reproduces spiky hair, an upraised forked hand, and the shifted face-box failure. Focused rig, face, raster-skeleton, and persistence verification passes 45/45.
- The exact pointer-drawn browser path passes in headed desktop Chrome with all 15 joints on the character and `3 of 3 found`; the inspected Mouth view tints only the coral mark while the dark head and gold hair remain unchanged. The required headed web-game client produced a clean renderer capture with no console-error artifact.
- `make checkall` passes with exit code 0 on isolated port 4249: format, lint, type-check, 205 unit tests, production build, and 138 browser paths with 68 passed and 70 intentional skips. The tracked Playwright configuration is restored to canonical port 4221.

## Near-closed head and hair perception correction

- Replayed the second supplied in-app export through current automatic rigging. Its nearly closed dark head outline and connected gold hair outscored the shorter real arms, so strokes 0 and 1 became the arm pair and placed all six arm joints across the head and hair.
- Shoulder candidates now stay below the detected head-to-neck boundary when the selected character bounds contain a measurable head. Disconnected-head fixtures keep the prior topology path rather than applying an unsupported head cutoff. The supplied export now resolves to its dark arm strokes, left 5 and right 7.
- The complete detected head-outline box now constrains Face vertically as well as horizontally. On the supplied export both eyes select only blue source pixels, and Mouth selects 837 coral pixels with zero dark, gold, or blue pixels; before the fix, the eyes were primarily head and hair while Mouth selected 472 blue-eye pixels and no coral.
- The canonical RGBA bytes and source hash `ed987df6c62fc009567e49ffc3ec240cc1f9fb851d3016106ef52e23cddcd70d` remain unchanged. Stroke order, point coordinates, and pressure values also remain unchanged; the private export was not added to the repository.
- A generic red-green unit fixture covers the same near-closed head, hair, short-arm, and face geometry. Focused rig, face, raster-skeleton, and persistence verification passes 46/46.
- Two headed desktop Chrome pointer-drawing paths pass. The new inspected Joints capture keeps both arm chains below the head on dark strokes, and its Face capture tints only the coral mouth while preserving dark head and gold hair pixels. The required headed web-game client produced a clean renderer capture with no console-error artifact.
- `make checkall` passes with exit code 0 on isolated port 4250: format, lint, type-check, 206 unit tests, production build, and 141 browser paths with 69 passed and 72 intentional skips. The tracked Playwright configuration is restored to canonical port 4221.

## Joint-drag latency, Wave ownership, and colored mesh debug

- Joint dragging now keeps pointer-move previews inside the skeleton editor and commits the accepted correction once on pointer release or cancel. Keyboard movement remains immediate. On the supplied private upload, an 80-step headed Chrome drag produced one correction commit with no animation-frame gap above 25 ms.
- Joint-angle skinning now gives exclusive torso vertices only pelvis, torso, and head candidates, and evaluates complete soft-membership evidence before allowing a torso-to-one-arm seam. Head/arm adjacency and ambiguous torso/both-arm centers cannot inherit the waving shoulder.
- The curated Wave peak uses a 0.92-radian shoulder lift and 0.34-radian elbow bend so coarse upload meshes keep the raised hand clear of the face instead of amplifying uncertain shoulder triangles.
- On the supplied `doodle-test.png` at the deterministic 800 ms Wave peak, all 111 torso-only vertices, all 12 head/right-arm boundary vertices, all 6 torso/both-arm vertices, and all 10 torso/right-arm boundary vertices have zero right-arm influence. Torso-only displacement is limited to the authored axial lean, averaging 1.49 px with a 2.04 px maximum.
- Mesh debug is an independent, default-off live overlay built from the actual animated triangle positions. Edges are color-coded by body-group ownership with a visible Head, Torso, Left arm, Right arm, Left leg, and Right leg legend; Skeleton debug can be shown at the same time.
- Debug overlays remain presentation-only: hiding them restores exact canvas bytes, project exports are byte-identical with or without overlays, and save/reopen does not persist either toggle.
- Focused verification passes 35 unit tests and two headed desktop Chrome paths covering the colored/transient overlay and asymmetric attachment. The required headed web-game client capture was inspected with the six ownership colors and produced no console-error artifact; the supplied upload also produced no browser console errors or failed 4xx/5xx requests.
- `make checkall` passes with exit code 0 on isolated port 4253: format, lint, type-check, 210 unit tests, production build, and all 73 applicable browser paths with 74 intentional device skips. The three Wave-dependent desktop references were refreshed after direct expected-versus-actual inspection; the tracked Playwright configuration is restored to canonical port 4221.

## Shoulder attachment and Mesh paint ownership correction

- Replayed the supplied private `doodle-test.png` upload through automatic rigging. Its shoulders previously collapsed to x=284 and x=303 beside the neck; filled-upper-torso detection now resolves tied arm traces toward the visible attachments at x=248 and x=339 while retaining the prior behavior for sloped and hollow torsos.
- Accepting a corrected skeleton now rebuilds the support mesh and automatic body-group seed from those corrected joints before applying any manual ownership strokes. Final per-vertex memberships are recomputed from the edited triangle groups so animation and the debug overlay consume the same ownership result.
- Added a **Mesh paint** tab under **Fix character** with labeled Head, Torso, Left arm, Right arm, Left leg, and Right leg colors, an 18 px brush, live triangle feedback, and **Clear mesh paint** to restore automatic ownership.
- Mesh brush movement previews locally and records one correction on pointer release or cancel. The exact supplied upload displayed 4,086 triangles across all six groups; one Right arm gesture changed the live ownership map from 623 to 656 right-arm triangles while the source-canvas hash remained `4aa848a0`.
- Mesh paint strokes persist through browser save/reopen and project export/import. A headed Chrome regression uploads a real generated PNG, repaints a torso triangle, proves the source canvas bytes are unchanged, and verifies the same edited ownership count after both persistence paths.
- `make checkall` passes with exit code 0 on isolated port 4255: format, lint, type-check, 216 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Axial-core mesh ownership boundaries

- Support-mesh classification now protects anatomical head and torso interiors before nearby limb distances compete. The head uses the corrected head-to-torso gap and shoulder span, while the torso uses the corrected shoulder-to-hip envelope; intentionally mixed shoulder and hip seams remain available for smooth deformation and Mesh paint correction.
- On the supplied private `doodle-test.png`, the head core changed from 1,103 Head, 9 Left arm, and 24 Torso vertices to all 1,136 vertices owned by Head. The central torso no longer contains arm ownership, with only the intended narrow hip seam retaining leg membership.
- A regression requires head and torso interior samples to be exclusively axial while retaining the existing corrected-shoulder seam behavior and membership normalization for legacy rigs.
- The supplied upload passed in headed Chrome with the six-color Mesh debug overlay. The inspected result shows a pink Head core, green Torso core, and limb colors confined to their appendages and narrow attachment seams; the source artwork remains unchanged.
- `make checkall` passes with exit code 0 on isolated port 4255: format, lint, type-check, 218 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Live brush-footprint outlines

- Drawing Brush, Eraser, Box, and Circle now show a high-contrast circular footprint at the pointer before and during a gesture. The outline follows the selected line width; Fill hides it because Fill has no radius-based footprint.
- Cutout, Mesh paint, and Face paint show the same two-ring cursor in artwork coordinates, so scaling the editor does not change the represented source-pixel radius. Mesh stroke preview width now matches the full painted diameter.
- Hover and pointer movement without an active gesture update only the presentation overlay. Headed checks on Drawing and the supplied upload's Cutout, Mesh paint, and Face tabs recorded zero corrections or source changes before painting.
- Focused component coverage verifies hover visibility, coordinate mapping, selected-size updates, and no Mesh paint commit before pointer down. Headed Chrome captures were inspected for all four editor surfaces, and the required web-game client completed without a console-error artifact.
- `make checkall` passes with exit code 0 on isolated port 4255: format, lint, type-check, 218 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Full-torso automatic mesh ownership

- Reopened the prior axial-core ownership fix after the supplied upload showed that its narrow central torso sample missed limb-colored cells along the visible body sides.
- Filled, meaningfully wide torsos now derive a tapered body envelope from torso length as well as shoulder and hip span. Thin-stick and hollow figures retain their narrow contour-based ownership; triangle ownership uses the complete filled-body envelope, while per-vertex weighting retains only small explicit shoulder and hip seam zones for smooth motion.
- The regression now checks a bulging torso interior instead of a narrow vertical strip. Before the fix, Left arm, Right arm, Left leg, and Right leg all appeared in that region; focused mesh and Wave tests pass after the correction.
- On the exact private `doodle-test.png` upload in headed Chrome, the 30 px contour band around the visible torso changed from 222 limb-owned triangle centers to zero. All six body groups remain present elsewhere, the Mesh paint overlay was inspected directly, and the source texture was not edited.
- The required headed web-game client produced a clean renderer capture, and the exact-upload browser path reported no console errors.
- The existing thin-stick Wave visual regression remains byte-compatible, proving the filled-body correction does not claim actual stick limbs.
- `make checkall` passes with exit code 0 on isolated port 4256: format, lint, type-check, 218 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Wave neck and shoulder seam continuity

- Replayed the supplied private `doodle-test2.png` upload through automatic rigging. At the active Wave pose, adjacent one-pixel neck and shoulder vertices could retain incompatible torso-only and right-arm-only skin chains, stretching and flipping source-textured triangles into detached shards.
- Arm-owned boundary vertices now retain their available axial memberships, ambiguous both-arm boundaries suppress shoulder motion continuously, and the six-candidate skinning budget preserves the complete torso, head, and arm candidate set instead of creating top-four cutoff cliffs.
- The synthetic regression covers an arm-owned both-arm center, a dominant right-shoulder seam, and an arm-owned neck seam while preserving normalized weights and the existing anatomical exclusions.
- The exact upload passed in headed Chrome at 400 ms and again one 1,600 ms Wave cycle later. The two rendered frames were byte-identical with SHA-256 `2ea7467a6a922958a8ad85d3e18b005372431f62cb8684d80d76abcd316125fe`; the neck, shoulder, raised arm, and hand remained continuously attached with no detached texture triangles or console errors.
- The private artwork and local project export were not added to the repository. `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 218 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration remains on canonical port 4221.

## Automatic neck and independent hip attachments

- Uploaded-raster head joints now use the detected head-to-neck boundary instead of the face center. Face-region detection keeps its independent head-local center, so moving the skeletal pivot does not change the detected eyes or mouth.
- When a curved or diagonal lower torso has no shared horizontal connector row, each side now follows its own continuous outer contour and anchors at the body-to-leg turn instead of falling back to the shared 78% template height.
- On the supplied private `doodle-test2.png`, the head moved from `(180, 129)` to the visible neck junction at `(180, 190)`. The hips moved from the shared fallback row at y=356 to independent source points `(170, 329)` and `(204, 324)`, matching the two visible leg-body turns. All 15 joints remain measured with zero template fallbacks.
- Generic hollow/curved and big-head regressions cover the missing-connector and neck-pivot cases. The source bytes and SHA-256 `5f76cd659a0893eed1822e608bc68aff5cb3e15033295de0009f5350e3620791` remain unchanged, and the private artwork/export were not added to the repository.
- The exact upload passed headed Chrome inspection, and the required web-game client produced two clean deterministic fixture captures. `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 219 unit tests, production build, and all 74 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Deterministic animation frame scrubber

- Every studio motion now exposes an accessible, one-based **Frame N of total** scrubber on a fixed 60 fps reporting grid. For example, Wave reports 96 frames, Run reports 48, and Idle reports 120.
- Pointer or keyboard scrubbing pauses playback and seeks to the exact corresponding source time. In the Wave regression, Frame 25 resolves to 400 ms, ArrowRight advances to Frame 26 with a changed rendered pose, and **Play animation** resumes and loops from the selected frame.
- Changing motions resets the playhead coherently to Frame 1 and updates the total for the newly selected clip. The interaction is covered in desktop, tablet, and phone browser projects.
- Headed Chrome inspection confirmed the visible Frame 25 of 96 state, paused playback, and the PixiJS WebGL renderer with zero console errors. The required web-game client produced two clean deterministic fixture captures.
- `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 219 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Bottom-neck automatic alignment

- Automatic raster rigs now anchor the lower neck at the center of the authored foreground run between the detected head boundary and the existing torso height. If no supported neck run exists, the previous torso estimate remains unchanged.
- A generic offset-neck regression keeps the torso joint on the visible neck-to-body junction while independently checking the accepted shoulder, hip, and foot placements.
- On the supplied private `doodle-test2.png`, the lower neck moved onto the authored stroke at `(183, 218)` beneath the head joint at `(180, 190)`. The accepted shoulders remain `(159, 217)` and `(215, 225)`, and the hips remain `(170, 329)` and `(204, 324)`; all 15 joints are measured with zero template fallbacks.
- The exact upload passed headed Chrome inspection in both Joints confirmation and the active Wave reveal with the neck continuously attached and no console errors. The private artwork was not added to the repository.
- `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 220 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Raised-arm mesh ownership

- Filled torsos now preserve an explicit arm-owned core from just beyond each shoulder socket through the elbow. The small socket seam still blends smoothly, while both vertex memberships and dominant triangle groups prevent the torso envelope from reclaiming actual upper-arm artwork.
- A focused regression reproduced the reported failure with both `right-arm` and `torso` triangles in the upper-arm corridor. The corrected mesh assigns that entire corridor to `right-arm`.
- On the supplied private `doodle-test2.png`, all 74 triangle centers measured between the right shoulder and elbow are right-arm owned, with zero torso-owned centers. That arm-only measurement was later shown to be insufficient because it did not inspect the complete torso contour; the following correction records the full-body acceptance.
- The accepted automatic joints remain unchanged at the lower neck `(183, 218)`, shoulders `(159, 217)` and `(215, 225)`, and hips `(170, 329)` and `(204, 324)`. All 15 joints remain measured with zero template fallbacks, and the original source texture was not edited.
- `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 221 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Full hollow-torso mesh ownership

- Reopened the ownership work after the supposedly fixed Wave screenshot still showed purple, red, and orange limb ownership inside the authored body. The prior shoulder-to-elbow measurement had missed the visible torso failure and was not valid full-character acceptance.
- Broad torso detection now recognizes both filled interiors and genuinely wide hollow outlines by measuring paired support on opposite sides of the torso centerline. Explicit shoulder-to-hand and hip-to-foot corridors keep real limbs limb-owned beyond their anatomical seams.
- The generic hollow-body regression fails before the correction with all four limb groups inside the torso contour. It now requires the full body outline to be torso-owned while independently checking the arm and both leg interiors.
- On the exact private `doodle-test2.png`, the measured body envelope changed from 407 torso centers plus 212 incorrectly limb-owned centers to 619 torso centers and zero limb-owned centers. Headed Chrome inspection confirms the complete torso is green in both Mesh paint and Wave Frame 25, with limb colors beginning outside the shoulder and hip seams.
- The accepted automatic joints remain unchanged at the lower neck `(183, 218)`, shoulders `(159, 217)` and `(215, 225)`, and hips `(170, 329)` and `(204, 324)`. All 15 joints remain measured with zero template fallbacks, the source artwork remains unchanged, and Chrome reports no console errors.
- `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 222 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.

## Bent-arm and wrist-bar joint tracking

- Replayed the supplied opaque PNG and found a false-green result: the UI reported 15 of 15 measured joints, but one shoulder, elbow, and hand chain remained bunched around the neck while the opposite chain followed the visible arm.
- The upper torso scan had collapsed to one persistent side at x=271. Both arm searches therefore started from that side even though the independently measured lower torso retained the valid two-sided span at x=200 and x=262.
- Arm search now uses the two-sided lower torso span only when the upper span is missing one side. A generic opaque-paper regression covers asymmetric hollow torso contours, bent arms, and perpendicular wrist bars while requiring both arm chains on their own side and preserving source bytes and the source hash.
- Focused automatic-rig, raster-skeleton, face, component-bound, and puppet verification passes 46 of 46 tests. On the exact upload, headed Joints reports 15 of 15 measured with zero template fallbacks: left shoulder/elbow/hand are `(203, 226)`, `(160, 242)`, `(117, 258)`, and right shoulder/elbow/hand are `(257, 226)`, `(310, 248)`, `(363, 269)` on their respective source strokes. The previously accepted hips, knees, and feet are unchanged.
- Headed Chrome inspection confirms both arm chains remain continuous in Joints and Wave Frame 25, and Chrome reports zero console errors. `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 223 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. Vitest is capped at four workers so the CPU-heavy raster corpus tests retain their original assertions and timeouts under workstation load; the tracked Playwright configuration is restored to canonical port 4221.

## Line and center-out circle drawing tools

- Added a straight Line tool with an accessible toolbar control and L shortcut. Its live preview and committed source-drawing action retain only the pointer-down and latest pointer positions, so one gesture remains one compact undoable action.
- Circle now treats pointer-down as its fixed center and the current pointer distance as a single radius. Dragging in any direction expands a true circle symmetrically instead of treating the two pointer positions as opposite corners of an ellipse.
- The versioned source-drawing contract accepts Line actions, so automatic rigs, local save/reopen, and project export can retain the new tool without changing original RGBA pixels.
- Focused unit, component, and rig-contract verification passes 47 of 47 tests. The drawing browser path passes with real mouse and CDP touch gestures on desktop, tablet, and phone; it checks live previews, exact Line and four-cardinal-point Circle pixels, unchanged scroll position, undo/redo, and Frame handoff.
- Headed Chrome captures confirm the six-tool layout, straight Line preview, center-out Circle preview, enabled animation handoff, and zero console errors. The required headed web-game client also produced a clean drawing-canvas capture. `make checkall` passes with exit code 0 on isolated port 4222: format, lint, type-check, 225 unit tests, production build, and all 77 applicable browser paths with 76 intentional device skips. The tracked Playwright configuration is restored to canonical port 4221.
