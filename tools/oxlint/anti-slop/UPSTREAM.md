# anti-slop provenance

- Source: https://github.com/dmmulroy/anti-slop (MIT, see `LICENSE`)
- Commit: `63dbb09f73438e550a6991dc6d778f979ffbf183` (tip of `main` on 2026-12-01)
- Copied from: `skills/install-anti-slop/assets/anti-slop/` (the plugin source without its tests)
- Registered: `oxlint.config.ts` loads `./tools/oxlint/anti-slop/index.ts` and turns on the generic rules plus `oxc/no-accumulating-spread`.
- Local changes: dropped `effect/`, `vendor/` and `rules/require-readable-spacing.ts` (the only user of `vendor/`).
