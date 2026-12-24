# @arraona/navigation

Plans GPS routes and turns them into driving directions.

Build a road graph with `buildGraph`, reuse it for `planRoute` calls and use `Announcer` to decide when to give instructions.

Keep speech playback and live route tracking in the [web client](../../apps/web/src/shared/navigation/). For simulated drivers, use [traffic](../traffic/README.md).

[Public API](./src/index.ts) · Import from `@arraona/navigation`, not from internal files.

## Source layout

- [routing](./src/routing/): `graph`, `route`, `steps`.
- [guidance](./src/guidance/): `announcer`, `phrases`.

## Tests

Run `bun run test` inside `packages/navigation`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/navigation` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
