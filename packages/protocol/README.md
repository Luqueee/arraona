# @arraona/protocol

Defines the messages exchanged by the multiplayer client and server.

Use `motion` and `markers` for city updates and `driverSnapshot` for profiles. Reuse the Zod schemas at network boundaries instead of duplicating validation.

When a message changes, update both the [client](../../apps/web/src/shared/network/) and the [server](../../apps/server/src/). Keep database access out of the protocol.

[Public API](./src/index.ts) · Import from `@arraona/protocol`, not from internal files.

## Source layout

- [network](./src/network/): `track-protocol`, `city-protocol`.
- [drivers](./src/drivers/): `profile-protocol`, `social-protocol`, `walk-protocol`.
- [competition](./src/competition/): `ranking-protocol`, `sprint-protocol`.

## Tests

Run `bun run test` inside `packages/protocol`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/protocol` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
