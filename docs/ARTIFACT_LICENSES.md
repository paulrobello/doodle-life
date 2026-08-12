# Artifact license ledger

Doodle Life does not currently ship third-party datasets, model weights, or user artwork.

| Artifact | Origin | License | Product role |
| --- | --- | --- | --- |
| CSS demo doodle in `apps/web/src/styles.css` | Authored for Doodle Life by the project | MIT | Clearly labeled onboarding fixture; never represented as model output |
| Original texture and visual/support masks in `packages/rig-format/src/fixture.ts` | Hand-authored for Doodle Life by the project | MIT | Source-only renderer fixture; explicitly not model output |
| Wave fixture and ten deterministic motion definitions in `packages/rig-format/src/fixture.ts` and `apps/web/src/puppet/motionLibrary.ts` | Hand-authored for Doodle Life by the project | MIT | Geometry-only test and product motion; creates no visible pixels |
| Fraunces variable font 5.3.0 via Fontsource | The Fraunces Project Authors / Fontsource package | SIL Open Font License 1.1 | Self-hosted display typography |
| Atkinson Hyperlegible font 5.3.0 via Fontsource | Braille Institute / Fontsource package | SIL Open Font License 1.1 | Self-hosted interface typography |

Add an entry here before importing any visible asset, fixture, dataset, model, checkpoint, or
motion clip. A code repository's license does not establish rights to linked data or weights.
