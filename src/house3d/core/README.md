# Vendored HouseRotator core

These files are copied from `brynkr/houserotator` (`src/core`, plus `src/viewer/cameraMath.ts` one level up)
at commit `1421dc8adc7ab2568466024d1dc0793c9213354d` (2026-11-29). They turn a plan (walls, openings,
rooms, roof settings) into 3D geometry: wall pieces around openings, floor slabs, and flat/gable/hip roofs.

Local changes, kept minimal so the files can be re-synced:
- `ids.ts` uses `crypto.randomUUID` instead of `nanoid`.
- `cameraMath.ts` defines `ViewPreset` itself instead of importing it from `core/bridge`.

Units are metres; plan (x, y) maps to 3D (X, Z), height to Y. SDraw converts its millimetre
drawing in `../adapter.ts`. Prefer fixing bugs upstream and copying the files back over.
