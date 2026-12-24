import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { analyze, type Policy } from "./analyze";
import { imports } from "./imports";

let root = "";
function file(path: string, content: string) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
function fixture(): Policy {
  root = mkdtempSync(join(tmpdir(), "arraona-architecture-"));
  file("apps/server/package.json", JSON.stringify({ name: "@arraona/server" }));
  file("packages/one/package.json", JSON.stringify({ name: "@arraona/one" }));
  file("packages/two/package.json", JSON.stringify({ name: "@arraona/two" }));
  file("packages/one/src/a/index.ts", "");
  file("packages/one/src/b/index.ts", "");
  return {
    workspaces: { "apps/server": ["packages/one"], "packages/one": [], "packages/two": [] },
    modules: { "packages/one/src/a": ["packages/one/src/b"], "packages/one/src/b": [] },
  };
}
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
});

describe("architecture boundaries", () => {
  test("reads type-only, re-export, dynamic and require imports but not comments", () => {
    expect(
      imports(
        `// import 'bad'\nimport type { A } from './a'; export type { B } from './b'; import('./c'); require('./d'); const text = "from 'bad'";`,
      ),
    ).toEqual(["./a", "./b", "./c", "./d"]);
  });

  test("allows registered imports through public barrels", () => {
    const policy = fixture();
    file("apps/server/src/main.ts", `import '@arraona/one';`);
    file("packages/one/src/a/use.ts", `import type { B } from '../b';`);
    expect(analyze(root, policy).errors).toEqual([]);
  });

  test("rejects unregistered dependencies, deep imports and unknown modules", () => {
    const policy = fixture();
    file("apps/server/src/main.ts", `import '@arraona/two/private';`);
    file("packages/one/src/b/use.ts", `import '../a/private';`);
    file("packages/one/src/new/index.ts", "");
    const errors = analyze(root, policy).errors.join("\n");
    expect(errors).toContain("module is not registered: packages/one/src/new");
    expect(errors).toContain("workspace dependency not allowed");
    expect(errors).toContain("workspace deep import is not allowed");
    expect(errors).toContain("module dependency not allowed");
    expect(errors).toContain("module deep import is not allowed");
  });

  test("rejects imports of a module's own barrel", () => {
    const policy = fixture();
    file("packages/one/src/a/use.ts", `import './index'; import '../a/index'; import '../index';`);
    const errors = analyze(root, policy).errors;
    expect(errors.filter((error) => error.includes("own barrel"))).toHaveLength(2);
    expect(errors.filter((error) => error.includes("workspace barrel"))).toHaveLength(1);
  });
});

describe("dependency and layer rules", () => {
  test("rejects workspace dependencies declared without permission", () => {
    const policy = fixture();
    file(
      "packages/one/package.json",
      JSON.stringify({ name: "@arraona/one", dependencies: { "@arraona/two": "workspace:*" } }),
    );
    expect(analyze(root, policy).errors.join("\n")).toContain("workspace dependency not allowed");
  });

  test("detects cycles in the dependency registry", () => {
    const policy = fixture();
    policy.modules["packages/one/src/b"] = ["packages/one/src/a"];
    expect(analyze(root, policy).errors.join("\n")).toContain("module dependency cycle:");
  });

  test("detects cycles including type-only dependencies", () => {
    const policy = fixture();
    file("packages/one/src/a/use.ts", `import type { B } from '../b';`);
    file("packages/one/src/b/use.ts", `import type { A } from '../a';`);
    expect(analyze(root, policy).errors.join("\n")).toContain("module import cycle:");
  });

  test("protects server inner layers from concrete adapters and infrastructure", () => {
    const policy = fixture();
    file(
      "apps/server/src/domain/entity.ts",
      `import '../adapters/db'; import '@colyseus/core'; import 'bun:sqlite'; import '@arraona/database';`,
    );
    const errors = analyze(root, policy).errors.filter((error) => error.includes("server inner layer"));
    expect(errors).toHaveLength(4);
  });
});
