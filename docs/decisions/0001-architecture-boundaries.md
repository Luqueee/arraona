# ADR 0001: Explicit architecture boundaries

## Status

Accepted.

## Context

Arraona is a Bun monorepo. Packages and their internal modules need stable public entry points and reviewable dependency boundaries. A directory or an import alone must not silently authorize a new dependency.

## Decision

Workspace dependencies and direct package source modules are recorded as root-relative paths in `tools/architecture/registry.ts`. A module is a direct directory under a package's `src` and exposes its public API through `index.ts`. Consumers use public entry points rather than another module's internals. Package and module names use lowercase kebab-case; new files and directories use kebab-case. Existing names can be migrated deliberately rather than breaking unrelated code.

Architecture and API checks enforce the repository's boundary contract. New packages and modules begin as proposals containing an owner, responsibility and explicit dependencies. Scaffold commands print proposals only: they do not create empty implementations or authorize registry entries. Implementations and registry changes require review.

## Graphics and native boundaries

The web renderer owns canvas selection, GPU resources, presentation and recovery. The engine geometry module owns the worker adapter, typed buffers, validation and TypeScript fallback. It depends only on the engine's existing workspace dependencies, never on a browser renderer. The native geometry maintainer owns the versioned numeric ABI and the dependency-free Rust crate. The desktop experiment owns its Metal device, window and assets and depends on that crate, not on web or simulation internals. Neither renderer advances game time. Cargo lockfiles fix external dependencies; experimental backends are selected explicitly.

## Consequences

Dependencies and public surfaces are visible in code review, at the cost of maintaining the registry when boundaries change. The scaffold output is guidance, not approval or a substitute for implementing useful behavior and tests.
