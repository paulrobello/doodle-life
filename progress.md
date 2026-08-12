Original prompt: the blink just squeezes the face towards the middle catching the mouth too instead of just the eyes

## Progress

- Reproduced the defect with the exact automatic asymmetric character at peak Blink: the symmetric eye-region scale pulled the lower eye boundary upward and deformed the mouth below it.
- Changed Blink to close each eye downward while pinning its lower boundary. Vertices assigned to the mouth are explicitly excluded even if a malformed rig overlaps face regions.
- Strengthened the exact headed Chrome flow so the open and closed captures use the same Wave frame. The regression now compares feature pixels directly rather than accepting any frame difference as proof of a blink.
- Added browser assertions that the blue eye pixels change while the red mouth, yellow hair, and dark outline remain pixel-for-pixel unchanged.

## Verification

- Focused renderer tests pass: 10/10.
- The exact automatic Blink flow passes in headed desktop Chrome at matching motion phases; only the configured eyes change.
- `make checkall` passes with exit code 0: format, lint, type-check, 116 unit tests, build, and 44 browser tests with 34 intentional device skips. The gate used isolated port 4222 because the supervised main dev server owns canonical port 4221.
- After the squash merge, the exact headed Blink check passed against the supervised main server on port 4221.
