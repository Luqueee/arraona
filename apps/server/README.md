# Dedicated city server

Run Docker Compose from the repository root. Supply an absolute path to a generated world root containing `world/events.json` and `world/cells/0_0/{streets,buildings}.json`. The world is mounted read-only and is not included in the image. Generate it separately using the project's world workflow.

```sh
export ARRAONA_WORLD_ROOT=/absolute/path/to/world-root
# Optional: comma-separated exact browser origins, including scheme and port.
export ARRAONA_ORIGINS=https://game.example.com
docker compose -f apps/server/compose.yaml up --build -d
curl -f http://127.0.0.1:2567/health
curl -f http://127.0.0.1:2567/metrics
docker compose -f apps/server/compose.yaml down
```

Compose binds the port to loopback only; it does not publish the server to the Internet. Remote clients require an explicitly configured reverse proxy with WebSocket support and an appropriate origin allowlist. Localhost browser origins remain allowed. Requests without an Origin header are also accepted, so origin checks are not authentication; restrict access at the network boundary. Protect `/metrics` at the proxy if exposing the service.

The `data/dedicated-host` bind mount persists SQLite (including its WAL files) and the street-damage log across container replacements. Back up the entire directory consistently while the server is stopped. Ensure Docker can read the world and write the data directory. Do not mount a different world over a running server; restart after changing it. The health endpoint reports readiness after the city room is created; metrics expose readiness and the current connected player count in Prometheus text format.

For a direct Bun run, `ARRAONA_HOST` defaults to `localhost`, `PORT` defaults to `2567`, `ARRAONA_DB` defaults to `data/arraona.sqlite`, and `ARRAONA_ORIGINS` is an optional comma-separated exact-origin allowlist. The first argument is the world root (default `public`). The container uses `0.0.0.0` internally while Compose limits the host binding to loopback.
