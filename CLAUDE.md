# Doodle Life Agent Bootstrap

This file is the operational handoff for any agent starting or resuming work in this repository. The product requirements in `PRD.md` are the source of truth. This file explains how to turn them into verified implementation work without drifting from the product promise.

## Start every session here

1. Read `AGENTS.md` and `PRD.md` in full before proposing architecture or editing code.
2. Run `git status --short --branch`, inspect the recent log, and list the current project files. Do not assume the documentation-only state described below is still current.
3. Inspect the `doodle-life` project board and resume an existing open card before creating a duplicate.
4. Work in a dedicated Git worktree for every follow-up unit after the initial repository commit.
5. Define the unit's acceptance criteria before implementation and verify each one individually before closing it.
6. Run the repository's real gate, headed browser checks for visual behavior, and a clean-tree check before reporting completion.

At the time this bootstrap was written, the repository contains only `PRD.md`, `.gitignore`, and this file. There is no application scaffold, package manifest, Makefile, test suite, model, or dataset yet. Confirm that state rather than relying on it.

## Mission

Doodle Life turns a child's own person-shaped artwork into an animated 2D puppet that can walk, dance, react, and talk with the child's recorded voice.

The delight comes from seeing the child's actual drawing move. Product or technical choices that replace authorship with generated imagery are out of scope.

## Non-negotiable product invariants

### No generative imagery

Doodle Life may use discriminative computer vision, geometry, and signal processing. It may not generate, redraw, complete, clean up, restyle, inpaint, outpaint, or replace any part of a character.

Allowed model and algorithm outputs include:

- Character bounding boxes
- Foreground and support masks
- Joint coordinates, confidence, visibility, and presence
- Body-part labels and front/back ordering
- Meshes, UV coordinates, weights, and constraints
- Animation transforms, vertex tracks, and audio envelopes

Forbidden outputs include:

- Generated RGB character pixels
- Image-to-image or generative-video results
- Reconstructed hidden surfaces
- Synthetic mouth shapes, teeth, tongues, eyelids, or pupils
- Any visible mark that did not originate in child-supplied artwork

The visible rendering contract is always:

```text
originalTexture × visualMask
```

The accepted source texture is immutable and content-hashed. A `supportMask` may invisibly stabilize the mesh, but it must never reveal new pixels.

### Automatic first, guided confirmation before reveal

The normal flow is:

1. Draw or upload.
2. Analyze and rig automatically.
3. Confirm the prefilled **Frame**, **Outline**, and **Joints** steps in order.
4. Reveal the animated result.
5. Offer **Fix character** as a secondary action for further correction.

The three confirmation steps are required after a new drawing or upload, but making an edit is not. Show the automatic prediction immediately, keep **Continue** available, and preserve corrections across Back and Continue navigation. Saved and imported projects that already completed confirmation reopen directly in the animated studio. Layering and face controls remain post-reveal tools under **Fix character**. The primary product metric is the percentage of supported characters accepted through confirmation without editing an automatic prediction or opening **Fix character**.

### Child-directed privacy

- Prefer browser-local inference and storage wherever quality permits.
- Strip EXIF and location metadata before persistence or sharing.
- Request microphone permission only when the recording action begins.
- Keep cloud processing, cloud saving, sharing, and research contribution as separate guardian-controlled choices.
- Never use voice recordings for model training.
- Never use artwork or corrections for model training without separate guardian consent.
- Do not add advertising trackers, behavioral advertising, or unnecessary third-party analytics.
- Parent-gate destructive, public, and outward-facing actions.

### Supported MVP

Build first for one front-facing, full-body, person-shaped character drawn in the app or supplied as flat paper/tablet artwork. Hollow figures and thin stick limbs are required evaluation categories.

Clay, pipe cleaners, side views, missing or extra limbs, multiple characters, quadrupeds, and strong self-occlusion are later validation tracks. Do not claim they are supported until each has its own evidence.

## Settled technical direction

Use these as defaults unless measurements require a documented change.

### Product application

- React, Vite, and TypeScript
- Bun for package management and TypeScript task execution
- PixiJS 8 with WebGL for the 2D stage, mesh playback, backdrops, and composition
- Pointer Events plus canvas/WebGL for drawing input
- Web Workers for perception and geometry work
- IndexedDB for local projects and model caching
- MediaRecorder and Web Audio for the child's real voice and deterministic amplitude analysis
- Vitest for focused TypeScript tests and Playwright with Chrome for end-to-end and visual verification

### Vision and model development

- Python managed with `uv`
- PyTorch for training and teacher-model evaluation
- MMPose/RTMPose as the pose-estimation baseline
- SAM 2.1 and BiRefNet as segmentation candidates or teachers, not assumed production dependencies
- ONNX as the model deployment boundary
- ONNX Runtime Web with WebGPU acceleration and WASM fallback
- CVAT for annotation, DVC for dataset lineage, and MLflow for experiment/model lineage

Keep segmentation, pose, and candidate ranking independently testable at first. Consider a shared encoder only after evidence shows that it reduces download size or memory without degrading thin-stroke boundaries or joint accuracy.

### Rigging and animation

- Maintain separate `visualMask` and invisible `supportMask` artifacts.
- Build a Delaunay triangle support mesh with UVs referencing the immutable source texture.
- Use as-rigid-as-possible deformation as the reference-quality method.
- Transfer source motion angles while retaining the drawing's original bone lengths and proportions.
- Use curated motion clips with explicit root, foot-contact, projection, and body-group depth metadata.
- Bake reference ARAP vertex tracks in Python for the first implementation and play them in PixiJS.
- Consider a Rust/WASM ARAP worker only after profiling proves it is needed for local real-time deformation.

### Prototype service

A thin FastAPI service may run heavy development-time models and prepare reference rig artifacts. It is not permission to make server upload the permanent product default. Treat server inference as an explicit data boundary and keep it ephemeral for prototypes.

## Development environment

- Local web port: `4221`
- Private development URL: <https://doodle.pardev.net>
- Cloudflare Access is expected to restrict that hostname to the project owner.
- The tunnel routes `doodle.pardev.net` to `http://127.0.0.1:4221`.
- Vite must listen on port `4221` and allow the exact hostname:

```ts
server: {
  host: "127.0.0.1",
  port: 4221,
  allowedHosts: ["doodle.pardev.net"],
}
```

Do not change DNS, tunnel routing, Access policy, repository visibility, or deployment state without explicit authorization. Never commit credentials or Cloudflare tokens.

## Target repository shape

Grow toward this structure deliberately. Do not create empty abstractions solely to match the tree.

```text
apps/
  web/                  React, Vite, PixiJS application
packages/
  rig-format/           Versioned rig and motion schemas
  vision-web/           ONNX Runtime worker and model routing
services/
  vision/               Python prototype inference and ARAP preparation
ml/                     Training, evaluation, export, and dataset tooling
tests/
  fixtures/             Licensed evaluation fixtures and expected artifacts
PRD.md
AGENTS.md
Makefile
```

Keep visible source assets, shipped ONNX files, curated motion data, and schema fixtures trackable. Do not commit private drawings, voice recordings, raw datasets, model checkpoints, or generated experiment output.

## First implementation milestone

The first build session should establish the smallest real vertical foundation for the Phase 0 and Phase 1 work in `PRD.md`.

### 1. Repository and quality scaffold

- Create a Bun workspace and a Vite React TypeScript app under `apps/web`.
- Add a Python `uv` workspace only when the first executable Python seam is introduced; do not add an empty service for appearance.
- Add a mandatory root `Makefile` with real `setup`, `build`, `test`, `lint`, `fmt`, `typecheck`, `checkall`, `pre-commit`, `dev`, and browser-verification targets.
- Install pre-commit before the first push, including pinned gitleaks and private-key detection hooks.
- Track lockfiles.

### 2. Product shell

- Serve the app on port `4221` with the tunnel hostname allowed.
- Present two primary entry actions: **Upload a photo** and **Draw it here**.
- Build a responsive, touch-first shell for desktop, tablet, and phone.
- Preserve a child-friendly visual voice without copying the reference screenshots or another product's source.

### 3. Artwork input seam

- Implement upload decoding for PNG, JPEG, and WebP.
- Implement a pointer-friendly drawing surface whose canonical artifact is transparent RGBA source artwork.
- Preserve the original pixels and record a deterministic content hash.
- Do not add fake “AI” processing or return a repainted placeholder.

### 4. Versioned rig contract

Define and test the smallest serializable TypeScript rig schema containing:

```text
sourceHash
originalTexture reference
visualMask reference
supportMask reference
mesh rest positions, UVs, and triangle indices
skeleton names, parents, rest positions, confidence, visibility, and enabled flags
body group per triangle
optional face control regions
model and format versions
```

Use a hand-authored fixture rig only to exercise the renderer contract. Label it clearly as a fixture; do not present it as computer-vision output.

### 5. Observable vertical slice

- Render the fixture artwork as a PixiJS textured mesh without changing its visible pixels.
- Play one deterministic idle or wave fixture clip.
- Make the app state inspectable through a diagnostic route or JSON dump.
- Add a deterministic Playwright screenshot path with fixed viewport, disabled incidental animation, and predictable fixture data.
- Ensure the server and browser test processes terminate automatically.

### First-milestone exit gate

The first build milestone is complete only when:

- `make checkall` passes with format, lint, type-check, unit, and integration checks.
- A headed Chrome run verifies both upload and drawing entry paths.
- The local app loads on port `4221` and the authenticated tunnel reaches the same build.
- The deterministic screenshot shows the original fixture texture moving through geometry rather than replacement imagery.
- The diagnostic output identifies the source hash, rig-format version, clip, renderer, and current state.
- The working tree is clean and the implementation is committed atomically.

## Computer-vision work order

Do not begin by training an end-to-end model.

1. Freeze a creator-grouped, license-audited evaluation set spanning tablet, pencil, crayon, marker, paint, hollow outlines, stick limbs, lined paper, shadows, glare, disconnected marks, and overlaps.
2. Implement the complete-pipeline evaluation harness and the no-edit confirmation acceptance metric.
3. Benchmark classical segmentation, SAM 2.1, BiRefNet, and the Meta Animated Drawings baseline on the same fixtures.
4. Establish pose performance separately with RTMPose/MMPose.
5. Train compact drawing-specific segmentation and pose models only after the baseline identifies the real failure distribution.
6. Export candidate shipping models to ONNX and verify floating-point versus quantized parity before browser integration.

Use supervised fine-tuning and active learning from reviewed, guardian-consented corrections. Do not use reinforcement learning or silent online training.

## Testing and verification rules

- Tests must prove the product contract, not only implementation details.
- Add unit coverage for source hashing, rig-schema validation, transforms, mask/texture separation, motion interpolation, and persistence.
- Add visual regression fixtures for thin limbs, hollow figures, intentional holes, disconnected components, and limb overlap.
- Use Playwright with Chrome for real browser behavior and screenshots.
- Verify the exact tunnel path when web work changes host handling, service startup, or routing.
- Report the actual gate exit code. Never hide a failing command behind `tail`, `tee`, output suppression, or a later successful command.
- Do not mark a board criterion complete until its individual evidence exists.
- If no checker exists for a new language or package, add one before calling that package production-ready.

## Git and change discipline

- Work in a dedicated worktree and topic branch.
- Keep each unit surgical and commit it after its real gate passes.
- Rebase onto the latest target and squash-merge back to `main`.
- Remove the merged worktree and branch.
- Do not push, publish, create a remote, deploy, or change external access without explicit authorization.
- Preserve unrelated user or agent changes.
- Update `PRD.md` when product requirements change; update this file when operational guidance or settled architecture changes.

## Data and license discipline

- Maintain a per-artifact license ledger before importing a dataset, model checkpoint, code implementation, or motion clip.
- A code repository's license does not automatically grant rights to its linked data or weights.
- Use Meta Animated Drawings and other projects as research baselines. Do not copy source into Doodle Life without an explicit compatibility and provenance review.
- Group train, validation, and test splits by creator so near-duplicate photos of one drawing cannot leak across splits.
- Keep operational content separate from consented research contributions.
- Voice recordings are never training data.

## Decision rule

When an implementation choice is unclear:

1. Preserve the child's authorship and original pixels.
2. Preserve the automatic-first, guided-confirmation user experience.
3. Prefer the simplest measurable vertical slice.
4. Keep model stages independently testable until evidence justifies coupling them.
5. Prefer local processing and reversible changes.
6. Record a product-level change in `PRD.md` rather than allowing code to silently redefine the product.
