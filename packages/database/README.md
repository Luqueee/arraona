# @arraona/database

Stores driver profiles, garage favourites, race results and guest sessions in SQLite.

Call `openDrivers` on the server and pass its `db` to `createSessions`. The default path is `data/arraona.sqlite`; set `ARRAONA_DB` to override it. Use `openDrivers(":memory:")` for isolated tests and close the connection afterwards.

This package requires `bun:sqlite`. Never import it into the browser. Exchange profiles through [protocol](../protocol/README.md).

[Public API](./src/index.ts) · Import from `@arraona/database`, not from internal files.

## Source layout

- [drivers](./src/drivers/): `driver-store`.
- [auth](./src/auth/): `sessions`.

## Tests

Run `bun run test` inside `packages/database`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/database` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
