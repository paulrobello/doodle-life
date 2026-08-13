# Detection & Animation Improvement Plan

- **Date:** 2026-08-12
- **Status:** Completed on 2026-08-13; all 22 numbered items are implemented, individually verified, and merged through `cf4933f`
- **Scope:** the drawing-understanding pipeline (`artwork/`, `puppet/automaticRig.ts`) and the animation pipeline (`puppet/motionLibrary.ts`, `renderer/`, `packages/rig-format/`)
- **Source:** full code audit of both subsystems at commit `1d97008`, cross-checked against `PRD.md`, `progress.md`, and the debugging history

## How it worked at the audited baseline (one paragraph each)

**Detection** was entirely heuristic at source commit `1d97008` — no learned models shipped (`poseVersion: "doodle-life-mask-profile-heuristic-v6"`, `automaticRig.ts:171-175`). Artwork was rasterized, thresholded into a mask (`analysis.ts:35-75`), and a 15-joint humanoid template (`automaticRig.ts:86-102`) was refined by row/column scanning inside fixed vertical bands (shoulders 41–50 % of bounds height, hips 66–74 %, head 4–30 %). Face features were single connected components scored inside fixed head-local boxes. A 25×25 grid mesh over the bounding box received per-triangle body-group labels by nearest joint polyline.

**Animation** baked ten curated clips per rig as literal 5-keyframe vertex tracks (`motionLibrary.ts:72,92-127`). Poses were normalized *translations* per body group ramped along the joint chain — there was no forward kinematics; `parentIndices` was validated and drawn in the debug overlay but never transformed geometry. Per frame, `sampleMotionClip` interpolated full vertex arrays and PixiJS re-uploaded them per body-group mesh. Blink and Talk animated separate face sprites cut out of the base texture.

The six rounds of heuristic patching visible in `progress.md` (fused-mouth, antialiased-mouth, off-center torso, wave torso leak, rigid hand…) are each a real fix, but they are threshold-fitting against ~6 synthetic fixtures. The plan below is ordered to break that cycle: fix verified bugs, then make failure *visible* (confidence + metrics), then replace the weakest structures.

---

## Phase 1 — Verified bugs (fix first)

### 1.1 Body-group labels go stale after a manual joint correction
`createGridMesh` is called exactly once, inside `createAutomaticRig` (`automaticRig.ts:127`). `createAcceptedCharacter` (`projectState.ts:73-108`) replaces `skeleton.restPositions` from joint overrides but keeps the old `mesh.bodyGroupPerTriangle` — so dragging a shoulder moves the bone but not the triangle ownership that decides which vertices that bone animates. (Mask edits re-run rigging at `projectState.ts:88`; joint drags do not.)
**Change:** export the mesh build, re-run body-group classification with the corrected joints in `createAcceptedCharacter`.
**Verify:** unit test — drag a shoulder override far from its automatic position, assert the triangle labels near the new shoulder change accordingly; existing wave-torso regression stays green.

### 1.2 The tested blink/voice deformation path is not the rendered path
`applyBlinkDeformation` / `applyVoiceDeformation` (`stageModel.ts:166-197, 264-310`) produce deformed vertex arrays that `PuppetStage.tsx:432-435` never uploads — only `.mode`/`.level` are consumed; the sprite path (`PuppetStage.tsx:447`) does the actual pixel work, with the `0.92` blink constant duplicated in both places. Tests (`stageModel.test.ts:86-175`) exercise the dead path.
**Change:** delete the vertex-deformation outputs (or wire them up — pick one), keep a single named `BLINK_CLOSE_FACTOR` constant, and point the tests at the path that renders.
**Verify:** existing headed blink-locality regression; unit tests updated to the live path.

### 1.3 Walk/run root motion teleports at every loop
`walk: rootX: 0.22 * phase` and `run: rootX: 0.42 * phase` (`motionLibrary.ts:417, 429`) ramp monotonically then wrap to 0 — a visible snap every 1.2 s / 0.8 s.
**Change:** either make root motion cyclic, or accumulate the per-loop delta at wrap so the character keeps travelling (PRD FR-4 explicitly wants root movement + looping).
**Verify:** deterministic-time browser capture across a loop boundary shows continuous position.

### 1.4 Foot contacts are computed and thrown away
`createFootContacts` (`motionLibrary.ts:518-537`) and `sampleMotionClip`'s `activeFootJoints` (`rig-format/src/index.ts:892-894`) have zero consumers, while `lean` shear moves planted feet (`motionLibrary.ts:249`). The PRD's evaluation section lists "foot sliding during locomotion" as a metric.
**Change:** minimal version — exempt planted-foot vertices from `lean`/root sway during their contact windows; fold full ground-lock into Phase 4.2.

---

## Phase 2 — Detection quick wins (localized, high leverage)

### 2.1 Binarize the mask and raise the alpha threshold
`analysis.ts:167` stores raw alpha as the mask, and `DEFAULT_ALPHA_THRESHOLD = 1` (`analysis.ts:27`) makes a 1/255 antialias halo pixel "solid foreground" for every `mask[i] > 0` test downstream. This is the root cause of the antialiased-mouth bug class and of eraser residue staying detectable (`destination-out` leaves partial alpha, `drawing.ts:248`).
**Change:** `visualMask[i] = alpha >= T ? 255 : 0` with `T ≈ 32–64`; both analysis modes then have identical mask semantics.
**Verify:** the antialiased-bridge unit test (`puppet.test.ts:161`) plus a new eraser-residue test; visual baselines re-inspected.

### 2.2 Largest-connected-component bounds
`maskBounds` (`analysis.ts:77-114`) is the bbox of *every* foreground pixel — one stray dot, signature, or sun in the corner rescales every normalized detection band at once. `collectComponents` in `packages/evaluation/src/metrics.ts:44` is a working reference implementation.
**Change:** component-label the mask; take the largest component (plus any component ≥ N% of its area within a proximity radius) as the character; expose the rest for the Cutout step.
**Verify:** fixture with a signature mark in the corner — joints must match the clean-fixture positions.

### 2.3 Real per-joint confidence instead of a constant
Confidence is a mode-derived constant (0.72 alpha / 0.58 opaque) copied to all 15 joints (`automaticRig.ts:128, 166-168`), while every trace failure (`traceUpperLimb`/`traceLowerLimb`/`findTorsoSpan` → null) silently keeps the hardcoded template position at full confidence. The rig contract already has per-joint `confidence` and `visibility` fields.
**Change:** plumb a per-joint "measured vs template-fallback" flag out of `inferJointPoints`; emit low confidence + `visibility: "inferred"` for fallbacks.
**Then surface it:** the Face tab already ships an honest "N of 3 found / Not found" scoreboard (`CorrectionPanel.tsx:726-753`); give the Joints step the same treatment so a template-fallback hand invites a correction instead of masquerading as a detection.
**Verify:** fixture with arms the tracer cannot follow → those joints report low confidence; UI shows the flag.

### 2.4 Normalize decode resolution
`decode.ts` has no size cap, so a 4000×3000 phone photo runs the full O(W·H) analysis plus the brute-force limb search on the main thread, and the `Math.max(8, …)` absolute pixel floors sprinkled through `automaticRig.ts` (`:193, :341, :413, :439, :461, :511`…) change behavior with scale — the same drawing at two sizes takes different code branches.
**Change:** downscale the long edge to ~1024 px for *analysis* (keep native resolution for the texture, per the PRD's immutable-artwork contract); audit the absolute floors afterwards.
**Verify:** same fixture at 640 px and 4× scale produces equivalent normalized joints.

### 2.5 Face-detection robustness trio
- **Clip, don't reject:** a component poking past the fixed feature box is discarded entirely (`automaticRig.ts:1314-1339`) — a wide smile means "no mouth found". Clip components to the box instead.
- **Fix claim order:** left-eye claims pixels before right-eye/mouth with overlapping boxes (`automaticRig.ts:1183-1187, 1213-1248`) — glasses or a connected eye-line eat the right eye. Score all three jointly before claiming.
- **Tolerant flood fill:** `pixelMatches` requires exact RGBA equality (`drawing.ts:409-416`), leaving antialiased halo rings inside fills that later read as face-feature candidates. Add a small color tolerance.
**Verify:** existing fused-mouth/antialiased regressions plus new wide-smile and glasses fixtures.

### 2.6 Small consistency fixes
- Face brush scale hardcodes the 640 px drawing-canvas width (`CorrectionPanel.tsx:109, 960`) — derive from artwork size.
- Confirm EXIF orientation on the `decodeWithImageElement` fallback path (`decode.ts:126-152`, missing the `imageOrientation: "from-image"` hint the bitmap path passes).

---

## Phase 3 — Animation quick wins (smoothness + performance)

### 3.1 Kill the per-frame allocation churn
At 60 Hz with 625 vertices, each frame allocates a fresh 1250-element JS array in `sampleMotionClip` (`rig-format/src/index.ts:864, 879-887`, with a linear `findIndex` per sample) and **six** full `new Float32Array(...)` copies — one per body-group mesh (`PuppetStage.tsx:432-435`). The mouth plane already does it right (write into the existing buffer + `positionBuffer.update()`, `PuppetStage.tsx:450-461`).
**Change:** sample into a caller-supplied reusable `Float32Array`, binary-search the frame index, reuse per-mesh buffers, and precompute the depth `Map` (`stageModel.ts:453` does a linear `.find` per group per frame).
Also: `resolveSkeletonJointPositions` is evaluated unconditionally as an argument even when the debug overlay is off (`PuppetStage.tsx:466-471`) — guard it.

### 3.2 Bake once, not ten times
`inferVertexInfluences` runs with identical inputs once per clip — ten times per accepted rig (`motionLibrary.ts:76-96`). `jointPosition` does `indexOf` per call (`:391`) and `projectToJointChain` rebuilds segment-length arrays per call (`:348-351`) inside the per-vertex loop.
**Change:** compute influences once per rig and pass them in; memoize chains and name→index maps. This directly shortens the correction→reveal latency the PRD cares about ("time to first animated reveal").

### 3.3 Smoother clips within the current format
- 5 keyframes + lerp makes every sinusoidal motion a kinked triangle wave (`FRAME_PHASES`, `motionLibrary.ts:72`); raise to 9–13 samples (cost is small once clips are joint tracks — see 4.1 — but even as vertex tracks this is a cheap visual win).
- Clip switching hard-resets to rest (clock reset `stageModel.ts:136-143`; frame 0 is the rest mesh) — mid-cycle motion switches snap. A short vertex-space blend-to-rest window is a stopgap; real cross-fade needs 4.1.
- Blink clock runs while paused and repeats byte-identically every ~30–46 s (`PuppetStage.tsx:422-426`); pause it with playback and reseed per cycle wrap.
- Name the magic constants (`blendRadius = min(w,h)/24`, `0.68`, `0.92`, `0.65`, `±1000`, `(index-3)*10`) as documented exports — the TDD-for-visual-features pattern already used elsewhere in this repo.

### 3.4 Layering hardening
`(index - 3) * 10` depth (`motionLibrary.ts:539-550`) renumbers when a group is absent, unknown groups render frontmost, and a "front" arm override (±1000, `stageModel.ts:447-452`) occludes the face sprites pinned at `head + 0.5` (`PuppetStage.tsx:463-464`).
**Change:** fixed canonical depth table keyed by group name; place face layers relative to whatever is frontmost of head/arms.

---

## Phase 4 — Structural: make animation skeletal (the big one)

Everything in Phase 3 polishes a fundamentally limited representation: limbs *translate with a gradient* (proximal ≈ 0, distal ≈ 1, `groupDeformationWeight`, `motionLibrary.ts:311-325`), so a raised arm stretches instead of rotating — the existing test even encodes the stretch (`puppet.test.ts:495-497`). Wrist rotation is a hardcoded right-arm special case with winner-take-all group selection (`motionLibrary.ts:230-233, 267`). The fix is the standard pipeline the rig format was clearly designed for:

### 4.1 FK + joint-angle clips + linear-blend skinning
1. **FK evaluation:** traverse the already-validated, topologically-ordered `parentIndices` (`rig-format/src/index.ts:389-407`) to compose world transforms per joint.
2. **Clips as joint tracks:** author poses as per-joint rotations (+ root track) instead of normalized group offsets. Clips become rig-independent (no 10-clip re-bake on every correction), ~10× smaller, and **cross-fadable** — blending joint angles is trivial where blending arbitrary vertex arrays is not. Keep the baked-vertex-track clip format as the versioned interchange (the PRD allows "MVP vertex tracks"), bumping `rigFormatVersion` with a legacy loader.
3. **Linear-blend skinning:** replace `VertexInfluence` (group + scalar) with ≤4 `(jointIndex, weight)` pairs per vertex; deform as `v′ = Σ wᵢ·Mᵢ·Bᵢ⁻¹·v`. Bone lengths are preserved by construction; wrist/ankle/neck rotation stops being per-clip special cases; the seam-discontinuity bug class (torso leak, shoulder pop) disappears into continuous weights.
4. **Weights from geodesic distance** over the mesh graph (or heat diffusion) instead of Euclidean distance with one global `blendRadius` (`motionLibrary.ts:168`) — a hand resting near a hip stops inheriting leg motion.

This preserves the product invariant untouched: skinning is exactly the "meshes, UV coordinates, weights, and constraints" the AGENTS.md contract allows, and rendering stays `originalTexture × visualMask`.

### 4.2 Foot locking + root accumulation
With FK in place, consume the currently-decorative foot contacts: two-bone IK ground lock during contact windows plus continuous root accumulation across loops (completes 1.3/1.4, meets the PRD's foot-sliding metric).

### 4.3 Mesh that follows the silhouette
The 25×25 grid spans the bounding box, not the character (`automaticRig.ts:1039-1084`), so background triangles between the legs are labeled `left-leg`/`right-leg` and deform, and body-group labels come from an anisotropic normalized-space argmin (`:1086-1104`) that is mask-blind. The PRD already names the target: Delaunay support mesh + ARAP-quality deformation.
**Change:** triangulate the mask contour (constrained Delaunay), classify per-triangle groups in *pixel* space as soft memberships feeding the 4.1 weights.

### 4.4 Non-uniform face binding
`resolveFacePose` fits rotation + *uniform* scale (`PuppetStage.tsx:144-167`) while body deformation is sheared/non-uniform (`lean`, `scaleX/scaleY`), so face features drift off the holes punched in the base texture (`sourceCanvas.ts:86`) during `bow`/`surprise`.
**Change:** fit an affine transform, or skin the face layers to the head joint like any other geometry once 4.1 lands.

---

## Phase 5 — Structural: make detection see structure, not bands

### 5.1 Use the stroke graph the app already has (drawn input)
The canvas captures full vector strokes — tool, size, order, points, pressure (`drawing.ts:11-17`) — and throws them away at rasterization (`DrawingStudio.tsx:186`); pressure is captured and never used (`drawing.ts:454` vs `renderStroke:237-296`). A connectivity graph over strokes (endpoints, intersections, branch degree, lengths) yields limb topology directly: no row/column orientation bias (today a hanging arm is untraceable *by construction* — `traceUpperLimb` scans columns, `automaticRig.ts:449-520` — and falls back silently to the template), no antialiasing sensitivity, and stroke order is a free depth cue for the layering feature that currently has *no* automatic inference (`stageModel.ts:447-450` reads only manual overrides).
This is the single biggest structural improvement available and it is mostly funded by existing data. Uploads still need the raster path — that's 5.2.

### 5.2 Skeletonize the mask (uploaded input)
Replace the fixed-band searches (shoulders 41–50 %, hips 66–74 %, head ≤ 34 % — `automaticRig.ts:191-201, 1360-1401`) with medial-axis thinning → skeleton graph → terminal-branch classification by length and attachment point. This is what makes big-head characters, sitting poses, and eventually non-humanoids (`PRD.md` later validation tracks) representable at all, instead of silently emitting a wrong 15-joint humanoid for every input.

### 5.3 Decouple the coupled heuristics (interim hardening)
Until 5.2 lands: `hasSeparatedHips` currently gates the shoulder search mode and arm-split refinement (`automaticRig.ts:191-201`) — a skirt degrades the *arms*. Decouple these decisions and add a "no separated legs" rig variant (dress/mermaid case) rather than letting leg detection fail into template legs.

### 5.4 Evaluation harness that measures what actually breaks
`packages/evaluation/src/metrics.ts:93-147` measures only mask integrity; joint accuracy, template-fallback rate, and face precision/recall — the things `progress.md` shows failing repeatedly — are unmeasured, and every threshold is fit to ~6 synthetic fixtures with no held-out set.
**Change:** add joint-position error (PCK as the PRD specifies), per-joint fallback-rate, and face P/R metrics; build a small corpus of *real* doodles (the PRD's frozen, creator-grouped evaluation set); run it in CI so threshold edits show their generalization cost. This is the prerequisite for ever shipping the PRD's learned models — and for safely touching any Phase 2 threshold.

---

## Suggested sequencing

| Order | Work | Why first |
| --- | --- | --- |
| 1 | Phase 1 (verified bugs) | Small, provable, removes known wrongness |
| 2 | Phase 2.1–2.3 (mask binarization, component bounds, real confidence) | Each kills a whole recurring bug class; confidence unlocks honest UI |
| 3 | Phase 5.4 (metrics + corpus) | Must exist before more threshold tuning |
| 4 | Phase 3 (animation perf/smoothness) | User-visible polish, low risk |
| 5 | Phase 4.1 (FK + skinning) | Largest animation payoff; do as one design unit |
| 6 | Phase 5.1–5.3, 4.2–4.4 | Structural detection + the features FK enables |

Each numbered item should be one card / one worktree with its own acceptance criteria, verified through `make checkall` plus the headed-browser checks this repo already treats as the real gate for visual behavior.
