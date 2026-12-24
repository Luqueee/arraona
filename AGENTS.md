# Working on Arraona

These instructions apply to the entire repository. See [README.md](README.md) for running the test track and preparing the city map.

## Code language

Write all code in English. This includes identifiers, filenames, comments, documentation strings, test descriptions, log messages and developer-facing errors. Use the same rule for scripts, configuration keys you define and generated code templates. Keep player-facing text in its intended language and preserve external API names and data formats.

## Architecture

Use kebab-case paths, explicit named barrels and type-only imports. Inside a module import implementation files directly; outside it use its index. Across workspaces use the public package name. Register dependencies explicitly, never auto-approve new edges or increase quality limits to silence a check. See [ADR 0001](docs/decisions/0001-architecture-boundaries.md).

## Before editing

- Check the branch, worktree and local changes. Never discard or commit someone else's work. Use separate branches and worktrees for parallel tasks. Assign one owner to each shared file.
- Use Bun and respect `bun.lock`. Run `bun install --frozen-lockfile` in a new worktree. Do not share `node_modules`, build outputs or writable caches across worktrees.
- Before changing behavior, check the current specifications and open changes **in the worktree you will edit**. Use `/openspec-propose` for new proposals and follow the [project configuration](openspec/config.yaml). Write OpenSpec artifacts in Spanish, keeping structural headings and normative keywords in English.

## OpenSpec

Workflows live in [.agents/skills](.agents/skills). If the CLI is not installed, use Node.js 22.20 or later and run these commands from the repository root:

```sh
npx --yes @fission-ai/openspec@2.4.2 list
npx --yes @fission-ai/openspec@2.4.2 list --specs
```

- `openspec/specs/` describes current behavior. `openspec/changes/` contains proposals, designs, requirements and task lists.
- Keep proposals separate from implementation. Use `/openspec-apply-change` for approved changes and mark tasks complete only after verification. Validate with `npx --yes @fission-ai/openspec@2.4.2 validate <change> --strict`. Archive only when requested.

## Engine constraints

- **Simulation:** Preserve the fixed time step and interpolation in `packages/simulation/src/runtime/simulation.ts`. Keep physics independent of frame rate. Keep per-frame state out of React updates.
- **Rendering:** `FrameDriver.tsx` schedules frames on demand and `env/effects.tsx` runs the compositor. Do not add a second render loop. Reuse buffers and objects in hot paths. Release GPU resources and terminate workers on teardown.
- **World:** Review `packages/shared/src/data/contracts.ts` before changing data formats. Update the generator, consumers and affected tests together. Never hand-edit generated files. Use `--draft` instead of publishing the world to test local changes.
- **Networking:** Check both ends of each message in `apps/web/src/game/multiplayer/` and `apps/server/src/`. Treat the test track and city as separate scenarios. Verify client and server compatibility.
- **Assets:** Preserve provenance and licensing information in `apps/web/src/game/credits/`. Never commit `.env`, credentials, `mods/`, `data/`, `public/world/` or build outputs.

## Verification and delivery

- Use `bun run typecheck` for type changes and `bun test <file>` for affected behavior and its callers. For vehicle changes, also run `bun run test:driving` or `bun run test:models` as appropriate.
- For visual changes, open the affected scene in a browser. Check the final URL: a redirect to `?pista` does not verify the city. If data is missing, report what you could not test.
- For performance comparisons, keep the scene, map version, camera, vehicle, quality preset, resolution, DPR, browser and device constant. Separate warm-up from gameplay. Report sample size and percentiles. Never present CPU timings as GPU timings.
- Report the commands you ran, their results and any limitations. Do not describe a proposal as an implemented feature.
