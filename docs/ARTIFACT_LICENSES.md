# Artifact license ledger

Doodle Life does not currently ship third-party model weights or user artwork. The licensed real
doodles below are checked-in evaluation-only artifacts; they are not product artwork.

| Artifact | Origin | License | Product role |
| --- | --- | --- | --- |
| CSS demo doodle in `apps/web/src/styles.css` | Authored for Doodle Life by the project | MIT | Clearly labeled onboarding fixture; never represented as model output |
| Original texture and visual/support masks in `packages/rig-format/src/fixture.ts` | Hand-authored for Doodle Life by the project | MIT | Source-only renderer fixture; explicitly not model output |
| Wave fixture and ten deterministic motion definitions in `packages/rig-format/src/fixture.ts` and `apps/web/src/puppet/motionLibrary.ts` | Hand-authored for Doodle Life by the project | MIT | Geometry-only test and product motion; creates no visible pixels |
| Fraunces variable font 5.3.0 via Fontsource | The Fraunces Project Authors / Fontsource package | SIL Open Font License 1.1 | Self-hosted display typography |
| Atkinson Hyperlegible font 5.3.0 via Fontsource | Braille Institute / Fontsource package | SIL Open Font License 1.1 | Self-hosted interface typography |
| `tests/fixtures/real-doodles/william-robinson-person-1.png` | [Wikimedia Commons original](https://commons.wikimedia.org/wiki/File:Child_Art_Aged_4.5_Person_1.png), William Robinson; downloaded without modification; SHA-256 `ea42adee82b73784450e9763957570e5c4c2ca3b245bb03785bb56bc9c11905f` | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) | Creator-grouped calibration evaluation artwork and manual reference labels; not model output |
| `tests/fixtures/real-doodles/william-robinson-person-2.png` | [Wikimedia Commons original](https://commons.wikimedia.org/wiki/File:Child_Art_Aged_4.5_Person_2.png), William Robinson; downloaded without modification; SHA-256 `151e7c21e839e7c2d2ca21ff65fe78de72eb05f77b6beec572ed4b4f07ceae9a` | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) | Same creator group and calibration split as Person 1; manual reference labels; not model output |
| `tests/fixtures/real-doodles/eden-tooth-fairy-500px.jpg` | [Wikimedia Commons source](https://commons.wikimedia.org/wiki/File:Child%27s_Drawing_of_the_Tooth_Fairy.jpg), Eden; fixed Commons 500 px thumbnail downloaded without local modification; SHA-256 `6ebc33c5a32d152975bf8cb6eb0df824d3f9ac07199b40fbd5c638270c33c75d` | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | Separate-creator held-out evaluation artwork and manual reference labels; not model output |

Add an entry here before importing any visible asset, fixture, dataset, model, checkpoint, or
motion clip. A code repository's license does not establish rights to linked data or weights.
