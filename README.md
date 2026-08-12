# Doodle Life

Doodle Life turns one front-facing, full-body drawing into a browser-local animated 2D puppet. A
child can upload PNG, JPEG, or WebP artwork or draw on the touch-friendly canvas, then immediately
see the same source marks move through geometry.

The visible-pixel invariant is absolute:

```text
originalTexture × visualMask
```

The app never generates, redraws, cleans up, fills, or replaces visible character pixels. The
accepted source image is SHA-256 hashed; the invisible support mask is used only for geometry and
is excluded from the renderer binding.

## Run locally

Requirements: Bun 1.3.14+, Chrome, and Python `pre-commit` for the hook target.

```bash
make setup
make dev
```

Open <http://127.0.0.1:4221>. Vite binds only to `127.0.0.1`, uses port `4221`, and allows the
preconfigured `doodle.pardev.net` hostname. The repository does not alter DNS, tunnel, Access, or
deployment configuration.

Useful deterministic routes:

- `/?fixture=1&deterministic=1&time=500` opens the hand-authored fixture at a fixed motion frame.
- `/diagnostics?fixture=1&deterministic=1&time=500` also exposes source hash, rig/motion versions,
  renderer, clip, state, pixel contract, and local-privacy state as JSON.

## Verify

```bash
make checkall              # format, lint, types, units, builds, and headless Chrome
make test-browser-headed   # desktop, tablet, and phone profiles in real Chrome
make run-shot              # deterministic desktop screenshot regression
make evaluate              # stable synthetic baseline JSON
make pre-commit            # pinned secret scanning and repository checks
```

`make checkall` owns its Vite lifecycle and terminates the server after Playwright. Do not run a
second development server on port `4221` while that gate is active.

## MVP behavior

- Automatic local foreground analysis, heuristic joints, source-bound support mesh, and first wave
- Exactly ten deterministic geometry clips: idle, walk, run, wave, jump, happy dance, surprise,
  bow, sway, and rest
- Optional post-reveal cutout, skeleton, layering, and existing-feature face corrections with reset
- Color/image backdrops, placement, scale, rotation, caption, and simple shapes
- Explicit-action microphone permission, real voice capture/playback/rerecord/delete, and local
  amplitude-driven body motion
- IndexedDB project save/restore without an account
- Stable `.doodle.json` project import/export containing separately replaceable artwork, rig, scene,
  corrections, backdrop, and optional voice data
- One-shot grown-up checks before export and destructive actions
- Five-category synthetic evaluation coverage across two typed placeholder device profiles

Artwork decoding discards the uploaded container and persists only a freshly encoded canonical PNG,
which excludes EXIF and location metadata. Voice, artwork, and project data stay in browser storage
unless a grown-up explicitly downloads a project file. The app includes no analytics, advertising,
cloud-processing, training-contribution, or public-sharing path.

## Current limits

The automatic analysis in this MVP is a deterministic local baseline, not a learned segmentation or
pose model. It supports flat, front-facing, person-shaped art and is not evidence for clay, side
views, multiple characters, quadrupeds, missing/extra limbs, or strong self-occlusion. The evaluation
fixtures and device observations are explicitly hand-authored synthetic placeholders; their output
is harness validation, not a model-performance or release-quality claim. Numeric release thresholds
remain unset until a creator-grouped, license-audited evaluation set exists.

See [PRD.md](PRD.md) for the product contract and [docs/ARTIFACT_LICENSES.md](docs/ARTIFACT_LICENSES.md)
for fixture and visible-asset provenance.
