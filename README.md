# Doodle Life

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Doodle Life is a browser-local React, TypeScript, and PixiJS MVP that turns one front-facing,
full-body drawing into an animated 2D puppet. Children can upload artwork or draw in the app, then
move the same source marks through geometry without generated replacement pixels.

## Table of Contents

- [About](#about)
- [Features](#features)
- [Quick Start](#quick-start)
- [Prerequisites](#prerequisites)
- [Development](#development)
- [Available Commands](#available-commands)
- [Project Structure](#project-structure)
- [Privacy and Data](#privacy-and-data)
- [Current Limits](#current-limits)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Related Documentation](#related-documentation)
- [License](#license)

## About

The project preserves the child's original marks while using local computer vision, geometry, and
deterministic motion to animate them. It does not generate, redraw, complete, or replace visible
character pixels.

The visible rendering contract is:

```text
originalTexture × visualMask
```

The accepted source image is SHA-256 hashed. The renderer samples only that immutable texture
through the visual mask; the support mask stabilizes geometry but is never rendered.

## Features

### Artwork and Rigging

- Upload PNG, JPEG, or WebP artwork, or draw with Brush, Eraser, Line, Box, Circle, and Fill tools.
- Use pointer input, keyboard shortcuts, configurable color and brush size, undo, redo, and clear.
- Analyze transparent artwork from source alpha and opaque artwork against its estimated border
  background.
- Infer local heuristic joints, existing face marks, and a contour-constrained Delaunay support mesh.
- Confirm every new drawing through the prefilled **Frame**, **Outline**, and **Joints** steps. Edits
  are optional; saved and imported projects reopen directly in the studio.

### Animation Studio

- Play, pause, and scrub ten deterministic clips: Idle, Walk, Run, Wave, Jump, Happy dance,
  Surprise, Bow, Sway, and Rest.
- Inspect optional skeleton and mesh ownership overlays.
- Compose a scene with color or local-image backdrops, backdrop placement, character placement,
  scale, rotation, caption, scene shape, and available mouth expressions.
- Open **Fix character** for cutout, joint, mesh ownership, arm layering, and existing-mark face
  corrections, with a reset to the automatic result.
- Record, play, replace, or delete a real voice take. Microphone permission begins only from the
  explicit recording action, and the local amplitude envelope drives body or mouth movement.

### Local Projects

- Save, reopen, and delete projects in IndexedDB without an account.
- Import or export a validated `.doodle.json` bundle containing the canonical PNG, accepted rig,
  selected motion, scene settings, corrections, optional canonical backdrop, and optional voice
  recording plus its amplitude metadata.
- Download project exports directly. Starting over and deleting projects or voice recordings
  require a one-shot confirmation dialog.

## Quick Start

Install dependencies and the repository Git hook once per clone, then start Vite:

```bash
make setup
pre-commit install
make dev
```

Open <http://127.0.0.1:4221>. Vite binds to `127.0.0.1`, requires port `4221`, and allows the
preconfigured `doodle.pardev.net` hostname. The repository does not change Domain Name System
(DNS), tunnel, access-policy, or deployment configuration.

## Prerequisites

- Bun at the version declared by `packageManager` in `package.json`
- Google Chrome for Playwright browser checks
- Python `pre-commit` for the Git hook and `make pre-commit`

Run all commands from the repository root.

## Development

Useful deterministic routes:

- `/?fixture=1&deterministic=1&time=500` opens the hand-authored fixture at a fixed motion time.
- `/diagnostics?fixture=1&deterministic=1&time=500` also shows the project, renderer, mesh, blink,
  source-pixel-contract, and local-privacy diagnostics as JSON.

The Playwright gate starts and stops its own Vite server. Stop `make dev` before running browser
checks so port `4221` is available.

## Available Commands

| Command | Purpose |
| --- | --- |
| `make setup` | Install locked dependencies and prepare local tooling |
| `make dev` | Start the Vite development server on port `4221` |
| `make checkall` | Check formatting, lint, types, unit tests, builds, and headless Chrome |
| `make test-browser-headed` | Run non-screenshot end-to-end checks in desktop, tablet, and phone Chrome profiles |
| `make run-shot` | Run deterministic desktop screenshot regressions |
| `make evaluate` | Emit the five-category synthetic topology baseline with placeholder device inputs |
| `make evaluate-real` | Evaluate the deterministic local heuristic on the licensed real-doodle corpus |
| `make pre-commit` | Run pinned secret scanning and repository checks across tracked files |

## Project Structure

```text
apps/web/                    React, Vite, PixiJS application and browser-local pipeline
packages/rig-format/         Versioned rig, motion, and source-only rendering contracts
packages/evaluation/         Synthetic and licensed real-corpus evaluation harnesses
tests/e2e/                   Playwright behavior and visual-regression checks
tests/fixtures/real-doodles/ Licensed, annotated evaluation-only artwork
docs/                        Documentation standards and artifact provenance
Makefile                     Canonical setup, build, test, and verification targets
```

## Privacy and Data

Uploaded containers are discarded after orientation-aware decoding. The app persists only a
freshly encoded canonical PNG, so Exchangeable Image File Format (EXIF) and location metadata are
not retained. Artwork, voice, scenes, and saved projects stay in browser storage unless a user
explicitly downloads a project file.

The application has no analytics, advertising, cloud-processing, cloud-saving, research-
contribution, public-sharing, or speech-recognition request path. Voice recordings are never
training data.

## Current Limits

The automatic pipeline is a deterministic local baseline, not a learned segmentation or pose
model. It targets one flat, front-facing, person-shaped character with visible arms and legs.
Clay, side views, multiple characters, quadrupeds, missing or extra limbs, and strong
self-occlusion are not supported claims.

The synthetic evaluation uses five hand-authored topology categories and two placeholder device
profiles. A separate small, creator-grouped, licensed real-doodle corpus exercises joint, face, and
rig-integrity measurements. Both harnesses validate the pipeline, but neither is a release-quality
model or device performance claim.

## Troubleshooting

### Port 4221 Is Already in Use

Stop the existing `make dev` process before starting another development server or running browser
checks. To keep an intentional development server running, assign the Playwright gate an unused
port with `PLAYWRIGHT_PORT`.

### Playwright Cannot Find Chrome

Run `make setup` again from the repository root, then confirm that Google Chrome is installed.

### The Git Hook Is Missing

Run `pre-commit install` from the repository root. Use `make pre-commit` to run the configured hooks
across all tracked files.

## Contributing

Before submitting a change:

1. Keep visible character pixels traceable to the immutable source artwork.
2. Follow the [documentation style guide](docs/DOCUMENTATION_STYLE_GUIDE.md) for documentation.
3. Add or update focused tests and documentation for changed behavior.
4. Run `make checkall` and `make pre-commit` from the repository root.

## Related Documentation

- [Product requirements](PRD.md) - Product contract, scope, and acceptance metrics
- [Agent bootstrap](CLAUDE.md) - Product invariants, architecture, and verification workflow
- [Artifact license ledger](docs/ARTIFACT_LICENSES.md) - Provenance and license status for visible
  assets and evaluation fixtures
- [Documentation style guide](docs/DOCUMENTATION_STYLE_GUIDE.md) - Repository documentation rules

## License

Doodle Life is available under the [MIT License](LICENSE).
