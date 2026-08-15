# Doodle Life Product Requirements Document

- **Status:** Draft for implementation
- **Version:** 0.3
- **Date:** 2026-08-13
- **Product URL:** <https://doodle.pardev.net>

## 1. Product summary

Doodle Life is a web-based creative tool that turns a child's own person-shaped artwork into an animated 2D puppet. A child can draw in the app or upload a photograph of a drawing, confirm the automatic frame, outline, and joints, then see that same artwork walk, dance, react, and talk with the child's recorded voice.

Doodle Life uses computer vision to understand the artwork. It does not use generative image or video models. It never redraws, cleans up, completes, restyles, inpaints, or replaces the character. Every visible mark in the animation must come from artwork supplied by the child.

## 2. Product promise

> Your drawing comes alive. Doodle Life moves the marks you made; it does not invent new ones.

The promise is enforced as a technical invariant:

- The accepted source artwork is stored as an immutable texture with a content hash.
- Computer-vision models may produce only geometry and metadata: boxes, masks, joints, body-part labels, confidence values, depth order, mesh data, and animation curves.
- Rendering may resample source pixels during geometric deformation, but it must not synthesize replacement imagery.
- Generated RGB imagery, image-to-image translation, inpainting, outpainting, generative video, synthetic facial features, and hidden-surface reconstruction are prohibited.
- Derived masks or support geometry may stabilize animation, but they must never make new marks visible.

## 3. Problem

Children already create characters with identity and personality, but conventional animation tools require drawing skills, rigging expertise, and complex timelines. Existing AI animation tools often replace the source with generated imagery, weakening the emotional connection to the original drawing.

Doodle Life should provide the delight of animation without taking authorship away from the child.

## 4. Users

### Primary users

- Children who want to see a character move and speak
- Parents or guardians helping with camera, microphone, saving, and sharing

### Secondary users

- Teachers and activity leaders using drawing and storytelling exercises
- Families collaborating on short animated scenes

The interface must work for a child with minimal reading ability while keeping consent, storage, and sharing controls parent-gated.

## 5. Goals

1. Turn a supported character into a recognizable animated puppet with no required manual rigging.
2. Preserve the identity, imperfections, line quality, color, and proportions of the original artwork.
3. Let the child confirm the automatic frame, outline, and joints before the first animated reveal without requiring any manual edits.
4. Provide a small, delightful motion library and recorded-voice performance tools.
5. Work well on current desktop, tablet, and phone browsers.
6. Make privacy and guardian control foundational rather than post-launch additions.
7. Improve perception models through separately consented, reviewed corrections rather than uncontrolled online learning.

## 6. Non-goals

The initial product will not:

- Generate or redraw any part of a character
- Create hidden back, side, or interior artwork
- Turn the character into a 3D model
- Support arbitrary animals, vehicles, or scenery as articulated characters
- Support multiple interacting characters in one uploaded image
- Provide a professional keyframe-animation timeline
- Clone or synthesize a child's voice
- Train models on a child's content without separate guardian consent
- Use reinforcement learning or silently self-modify production models

## 7. Supported content

### MVP support

- One front-facing, full-body, person-shaped character
- A visible head, torso, and recognizable arm and leg regions
- Drawings created in the app
- Photographs or image files of flat paper artwork
- Pencil, crayon, marker, paint, and tablet-drawn characters
- Hollow outline figures and thin stick limbs as explicit evaluation categories

### Later validation tracks

- Missing, extra, or nonstandard limbs
- Strong side views, crouching, sitting, or self-occluding poses
- Clay characters
- Pipe-cleaner characters
- Multiple characters
- Quadrupeds and other articulated body plans

Clay and pipe cleaners remain part of the product vision, but they require separate segmentation, connectivity, lighting, and rig-quality validation before being represented as generally supported.

## 8. Core experience

### Step 1: Create or choose artwork

The child can:

- Draw directly on a tablet or browser canvas
- Upload PNG, JPEG, or WebP artwork
- Take or upload a photograph of paper artwork

The capture surface gives short, positive guidance: a front-facing character with visible arms and legs works best. The guidance must not imply that imperfect drawings are wrong.

### Step 2: Automatic understanding

Doodle Life automatically:

- Finds the complete character
- Separates it from the page or background
- Locates the body joints
- Determines which limbs pass in front of or behind the body
- Builds an invisible support mesh and skeleton
- Prepares an initial animation

The system may show brief progress feedback. When the rig is ready, every new drawing or upload enters a three-step confirmation flow with the automatic predictions already filled in.

### Step 3: Confirm the character

Before the first animated reveal, the child completes three short checks in order:

- **Frame:** confirm that the detected area contains the whole character.
- **Outline:** confirm the automatic visible mask and use Keep or Remove only when a mark was missed or page content slipped in.
- **Joints:** confirm the automatic skeleton and move a joint only when it misses the corresponding bend.

Each step must show the automatic result immediately and allow **Continue** without making an edit. Back and forward navigation must preserve accepted outline and joint corrections. Saved or imported projects that already completed confirmation reopen directly in the animated studio.

### Step 4: Animated reveal

A short idle or wave animation begins after the Joints step is accepted.

The reveal screen provides:

- Character playback
- Motion selection
- Voice recording
- Backdrop selection
- Position, scale, and rotation controls
- Save or export controls
- A secondary **Fix character** action

Voice recording opens from the reveal as an optional **Make them talk** workspace rather than another required creation step. It pairs a large, face-focused view of the source-only animated puppet with a compact control panel for expression, recording, playback, replacement, removal, and return to the studio. The preview must remain `originalTexture × visualMask`; its close-up may use only viewport, motion, and deterministic geometric transforms.

### Optional after reveal: Fix character

The confirmation flow covers the required Frame, Outline, and Joints checks. **Fix character** remains available after the reveal for further correction and is never required to play the animation. It can expose:

- **Cutout:** mark foreground or background to correct the visible mask
- **Skeleton:** move joints, disable missing limbs, or correct left/right assignments
- **Mesh paint:** repaint triangle ownership with labeled body-part colors when an automatic body-group boundary is wrong; accepted joint changes re-seed the automatic ownership map before paint overrides are applied
- **Layering:** set a limb to automatic, always in front, or always behind
- **Face:** select the left eye, right eye, or mouth and paint over the existing marks with a distinct feature color; the paint is correction metadata and never changes source artwork pixels
- **Reset:** restore the automatic prediction

Corrections must preserve both the automatic prediction and the accepted result so they can be compared, reverted, and—only with consent—used as training labels.

## 9. Functional requirements

### FR-1: Artwork input

- Provide a touch- and pointer-friendly drawing canvas with color, brush size, brush, eraser, straight line, outlined box, center-out circle, bounded fill, undo, and clear controls.
- Preserve the original drawing layer at its native resolution.
- Accept PNG, JPEG, and WebP uploads.
- Correct image orientation and strip metadata before persistent storage or sharing.
- Allow cropping or retaking when no complete character can be found.

### FR-2: Automatic character analysis

- Produce a whole-character box, exact visible mask, support mask, skeleton, joint confidence, limb-presence flags, and body-part ordering.
- Use the transparent drawing layer directly when artwork is created in the app.
- Evaluate multiple mask candidates for uploaded photos when necessary.
- Preserve thin strokes, intentional holes, disconnected marks, hands, feet, hair, and accessories whenever they belong to the character.
- Never fill an uncertain area with generated color or texture.

### FR-3: Rig construction

- Create a continuous 2D support mesh with texture coordinates sampling the immutable source artwork.
- Bind joints to the mesh without requiring joints to coincide with mesh vertices.
- Separate the exact visible mask from invisible support geometry.
- Detect mesh inversion and excessive texture distortion.
- Store rigs in a versioned, implementation-independent format.

### FR-4: Motion

- Launch with a curated library containing at least idle, walk, run, wave, jump, happy dance, surprise, bow, sway, and rest motions.
- Transfer joint angles while retaining the character's original limb lengths and proportions.
- Rotate existing hand artwork around the detected terminal wrist joint in motions such as Wave, keeping the hand attached to the forearm and never adding visible pixels.
- Support root movement, looping, foot-contact metadata, and front/back limb ordering.
- Keep the first animation available immediately after rigging; load or prepare additional clips on demand.

### FR-5: Voice and facial performance

- Record the child's actual voice through the browser with guardian-visible microphone permission.
- Open microphone permission only from an explicit **Record voice** action.
- Provide a waveform from the real local amplitude envelope, duration, playback or pause, **Record again**, parent-gated **Remove voice**, and **Continue** controls.
- Offer labeled Rest and Happy preview modes without manufacturing a facial expression: Rest holds the motion clip while voice deformation plays, and Happy keeps the selected motion playing.
- Derive an audio-amplitude envelope locally and sample it at the current playback time with deterministic interpolation and silence gating, so the mouth follows the recorded rhythm instead of holding one peak value.
- Offer Neutral, Happy, and Frown mouth expressions when a mouth region is detected. Curve only the existing detected mouth pixels through geometry, keep the choice separate from the Rest and Happy body-preview modes, and persist it with the local scene.
- Animate only existing face or body regions using deterministic geometric deformation.
- When at least one eye region is configured, blink those existing eye pixels at source-seeded intervals while playback is running. Pause the blink clock with body motion and reseed its schedule at each clip-cycle wrap. Keep deterministic-time playback reproducible, leave mouth-only or unconfigured faces unchanged, and never add eyelids or other marks.
- If no mouth is present, use head and body movement rather than adding one.
- Do not synthesize speech, clone the voice, or use voice recordings for model training.

### FR-6: Scene composition

- Provide color and image backdrops.
- Allow an uploaded backdrop with position adjustment and removal.
- Allow the character to be positioned, scaled, and rotated without modifying the source texture.
- Support simple text overlays and basic scene shapes after the core animation loop is reliable.

### FR-7: Saving and sharing

- Support local project persistence without requiring an account.
- Make the secure web app installable as a standalone PWA with local browser, Apple touch, and installable-app icons plus a same-origin web app manifest.
- Save the original artwork, accepted rig, selected motion, scene settings, and voice recording as separately replaceable assets.
- Export the deterministic local project bundle directly without an adult check.
- Parent-gate outward sharing or publishing, including any future video-sharing flow.
- Do not make a child's project publicly discoverable by default.

### FR-8: Correction-derived improvement

- Product use must not require contributing data.
- Offer a separate guardian-controlled opt-in for model improvement.
- Record exact mask deltas, accepted joints, limb-presence changes, left/right swaps, face regions, and layering overrides only after consent.
- Support consent withdrawal and deletion of contributed data.
- Never train directly from unreviewed live-session data.

## 10. Technical architecture

### Web application

- React, Vite, and TypeScript
- PixiJS 8 with the production WebGL renderer
- Browser drawing and composition tools built on Pointer Events and canvas/WebGL
- Web Workers for model inference and geometry preparation
- IndexedDB for local projects and versioned model caching
- MediaRecorder and Web Audio for recorded voice and deterministic amplitude analysis
- Playwright with Chrome for end-to-end browser verification

### Vision and model development

- Python managed with `uv`
- PyTorch for training and teacher-model evaluation
- MMPose/RTMPose for the custom pose baseline
- SAM 2.1 and BiRefNet as segmentation candidates or teachers, not assumed shipping dependencies
- ONNX as the deployment boundary
- ONNX Runtime Web with WebGPU acceleration and WASM fallback
- CVAT for masks, skeletons, visibility, and body-part annotation
- DVC for dataset lineage and MLflow for experiments and model registry

### Rigging and playback

- Delaunay triangle support mesh
- As-rigid-as-possible deformation for reference-quality shape preservation
- Curated BVH motions converted into a compact canonical clip format
- MVP vertex tracks prepared by the Python rigging process and played by PixiJS
- A later Rust/WASM ARAP worker considered only after profiling proves that local real-time deformation is required

### Prototype service

A thin FastAPI service may host heavy development-time inference and prepare reference ARAP tracks. This is a prototype and fallback boundary, not a requirement that all production artwork be uploaded. Production should move compact perception into the browser wherever quality and device performance allow.

## 11. Rig artifact contract

Every saved rig must identify its provenance and keep visible imagery separate from geometry:

```text
sourceHash
originalTexture
visualMask
supportMask
mesh:
  restPositions
  textureUVs
  triangleIndices
  bodyGroupPerTriangle
skeleton:
  jointNames
  parentIndices
  restPositions
  confidence
  visibility
  enabledFlags
face:
  optional eye and mouth control regions
models:
  detectorVersion
  segmentationVersion
  poseVersion
rigFormatVersion
```

The renderer may display only `originalTexture × visualMask`. The support mask, mesh, and model outputs remain invisible.

## 12. Computer-vision plan

### Baseline

1. Reproduce representative results from Meta's Animated Drawings pipeline as a research baseline.
2. Create a frozen, creator-grouped evaluation set before custom training.
3. Measure the complete automatic pipeline, not only model-level average precision.
4. Treat segmentation as the first optimization target and pose as a separate model and failure surface.

### Initial segmentation strategy

Generate several candidates from:

- Classical page-background, contour, and flood-fill processing
- SAM 2.1 prompted by the character box, joints, and bone samples
- BiRefNet or another high-resolution foreground model
- A later compact, drawing-specific segmentation network

Choose candidates using deterministic checks for joint and bone coverage, thin-stroke recall, intentional-hole preservation, clipping, connectivity, and unexplained background.

### Custom models

The first custom shipping models should remain independently testable:

- A high-resolution one-channel segmentation model with a mobile-class encoder and boundary/thin-stroke losses
- A compact RTMPose-style heatmap model for the Doodle Life skeleton
- A lightweight confidence and mask-candidate ranking model
- Optional eye and mouth region detection after body rigging is reliable

A shared encoder is a later optimization, contingent on evidence that it reduces download size and memory without harming mask boundaries or joint accuracy.

### Annotation schema

Each training example may include:

- Whole-character box
- Exact visible mask and invisible support mask
- Joint coordinates, confidence, visibility, and absence
- Left/right body-part identity
- Limb masks and overlap order
- Existing eye and mouth regions
- Drawing medium and failure-mode tags
- Automatic prediction and final accepted correction

### Improvement loop

- Use supervised fine-tuning and active learning, not reinforcement learning.
- Prioritize low-confidence inputs, candidate disagreement, unusual topology, high correction magnitude, and underrepresented media.
- Review labels before training.
- Retrain in batches and version every dataset, configuration, checkpoint, and exported ONNX artifact.
- Block release when a model regresses on the frozen evaluation set or an important drawing category.

## 13. Evaluation

### Primary product metric

**No-edit confirmation acceptance rate:** the percentage of supported characters accepted through Frame, Outline, and Joints without changing an automatic prediction or opening **Fix character**, reported overall and separately for every drawing category.

### Supporting metrics

- Whole-character box containment
- Mask boundary F-score
- Thin-stroke recall
- Intentional-hole preservation
- Joint PCK normalized by character height
- Missing-limb precision and recall
- Left/right swap rate
- Limb-order error rate
- Mesh inversion and texture-distortion rate
- Foot sliding during locomotion
- Time to first animated reveal
- Model download size, peak memory, and inference latency by device class
- Floating-point versus quantized ONNX parity
- Percentage of displayed character pixels traceable to the immutable source texture

Numeric release thresholds will be set after the first stratified baseline rather than chosen without evidence.

## 14. Privacy, consent, and safety

Doodle Life is expected to be child-directed. Uploaded images, names written on paper, image metadata, voice recordings, persistent identifiers, and public sharing can create privacy obligations.

The product must:

- Prefer browser-local processing and storage when technically practical.
- Strip EXIF and location metadata.
- Request microphone access only at the moment of recording.
- Make recordings easy to preview and delete.
- Keep cloud processing, cloud saving, public sharing, and research contribution as distinguishable guardian-controlled choices.
- Provide direct notice, verifiable parental consent where required, data access, deletion, consent withdrawal, reasonable security, and defined retention periods.
- Exclude advertising trackers, behavioral advertising, and unnecessary third-party analytics.
- Exclude voice recordings from training.
- Keep contributed training data logically separate from operational user content.

## 15. Accessibility and child usability

- Use large touch targets and icon-plus-label controls.
- Avoid error language that judges the quality of the drawing.
- Pair color with shape or text so state is not color-only.
- Support keyboard navigation on desktop and visible focus states.
- Respect reduced-motion preferences outside the character animation itself and provide a pause control.
- Caption recorded audio when a parent supplies text; do not require speech recognition.
- Keep destructive actions parent-gated and confirm deletion of saved projects or recordings.

## 16. Delivery phases

### Phase 0: Evaluation foundation

- Establish the immutable-artwork contract and versioned rig format.
- Assemble and license-audit a stratified evaluation corpus.
- Build the pipeline benchmark and visual regression harness.

### Phase 1: First magic loop

- Draw or upload one supported character.
- Automatically segment, pose, and rig it.
- Require the prefilled Frame, Outline, and Joints confirmation sequence before revealing an idle or wave animation.
- Keep cutout and skeleton correction available after the reveal through **Fix character**.

### Phase 2: Reliable flat artwork

- Improve mask candidate selection and custom pose quality.
- Add ARAP deformation, limb ordering, and the curated motion library.
- Meet category-specific no-edit confirmation and visual-integrity gates.

### Phase 3: Voice and scenes

- Add recorded voice, amplitude-driven face/body performance, backdrops, composition, and local saving.
- Add deterministic export and parent-gated sharing.

### Phase 4: Production browser inference

- Export and quantize compact ONNX models.
- Run inference in workers with WebGPU and WASM fallback.
- Benchmark current iPhone, iPad, desktop Chrome, Safari, Firefox, and Edge targets.
- Define a guardian-gated ephemeral server fallback only where local quality is insufficient.

### Phase 5: Consented improvement and additional media

- Activate the reviewed, guardian-consented correction-data loop.
- Evaluate clay, pipe cleaners, nonstandard bodies, and more complex poses as separate expansion tracks.

## 17. Principal risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Hollow figures and stick limbs are lost during segmentation | The child's marks disappear or detach | High-resolution masks, multiple candidates, bone-guided scoring, dedicated thin-stroke metrics |
| Shadows, glare, lined paper, or folds become part of the character | Unwanted page content moves | Page normalization, background candidates, phone-photo evaluation set |
| Overlapping limbs have ambiguous ownership and depth | Incorrect bends or visual popping | Visibility labels, triangle body groups, depth hysteresis, optional layering correction |
| Missing or unusual limbs are hallucinated | Product violates the artwork contract | Per-joint presence flags, confidence gating, correction without generated body parts |
| Heavy models perform poorly on mobile browsers | Slow reveal or crashes | Teacher/student separation, ONNX quantization, workers, device benchmarks, bounded fallback |
| Training data or model weights have unclear rights | Product cannot safely ship | Per-artifact license ledger and legal review before ingestion or redistribution |
| Child data is collected without valid consent | Trust, legal, and safety failure | Local-first design, separated guardian choices, retention and deletion controls |
| 2.5D turns expose unseen surfaces | Requires invented pixels | Keep the MVP planar; do not inpaint or reconstruct hidden regions |

## 18. Research references

- [Animated Drawings paper](https://arxiv.org/abs/2303.12741)
- [Animated Drawings implementation](https://github.com/facebookresearch/AnimatedDrawings)
- [SAM 2 implementation and training guidance](https://github.com/facebookresearch/sam2)
- [BiRefNet high-resolution segmentation](https://github.com/ZhengPeng7/BiRefNet)
- [RTMPose paper](https://arxiv.org/abs/2303.07399)
- [MMPose](https://github.com/open-mmlab/mmpose)
- [Human-Art project](https://idea-research.github.io/HumanArt/)
- [PoPArt dataset](https://zenodo.org/records/7516230)
- [As-Rigid-As-Possible Shape Manipulation](https://cs.brown.edu/people/jhughes/papers/Igarashi-ASM-2005/paper.pdf)
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)
- [PixiJS renderer guidance](https://pixijs.com/8.x/guides/components/renderers)
- [FTC COPPA compliance plan](https://www.ftc.gov/business-guidance/resources/childrens-online-privacy-protection-rule-six-step-compliance-plan-your-business)

## 19. MVP exit criteria

The MVP is complete when:

- A child can draw or upload a supported character, complete the prefilled Frame, Outline, and Joints checks, and reach an animated result without required manual rigging edits.
- The displayed character uses only the child's source artwork.
- Walking, dancing, reactions, and recorded-voice performance work in a supported browser.
- The Frame preview, real Outline mask editor, and real Joints editor appear before the first reveal, preserve corrections while navigating, and work on desktop, tablet, and phone.
- Optional cutout, skeleton, mesh paint, layering, and face corrections remain available after the automatic reveal.
- Local saving and deterministic export work.
- The evaluation harness reports no-edit confirmation acceptance, integrity, quality, and performance by drawing category and device.
- Privacy, guardian consent, deletion, and sharing controls are implemented for every enabled data flow.
- Format, lint, type-check, unit, integration, and headed-browser gates pass.
