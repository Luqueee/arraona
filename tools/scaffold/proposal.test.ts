import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { propose } from "./proposal";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "arraona-scaffold-"));
  roots.push(root);
  mkdirSync(join(root, "packages/core/src/math"), { recursive: true });
  writeFileSync(join(root, "packages/core/package.json"), "{}");
  writeFileSync(join(root, "packages/core/src/math/index.ts"), "export {};\n");
  return root;
}
const common = ["--name", "new-part", "--owner", "team", "--purpose", "Own a responsibility"];

test("package proposal prints an explicit dependency without creating files", () => {
  const root = fixture();
  const result = propose("package", [...common, "--depends", "packages/core"], root);
  expect(result).toContain('"packages/new-part": ["packages/core"]');
  expect(result).toContain("creates no files and authorizes no dependencies");
  expect(existsSync(join(root, "packages/new-part"))).toBe(false);
});

test("module proposal targets the public module entry and registry", () => {
  const result = propose("module", [...common, "--package", "core", "--depends", "packages/core/src/math"], fixture());
  expect(result).toContain("Public entry: packages/core/src/new-part/index.ts");
  expect(result).toContain('"packages/core/src/new-part": ["packages/core/src/math"]');
});

test("rejects unsafe names, missing dependency declarations, and unknown dependencies", () => {
  const root = fixture();
  expect(() =>
    propose("package", ["--name", "../escape", "--owner", "team", "--purpose", "purpose", "--depends", "none"], root),
  ).toThrow();
  expect(() => propose("package", common, root)).toThrow("--depends");
  expect(() => propose("package", [...common, "--depends", "packages/missing"], root)).toThrow(
    "Dependency does not exist",
  );
  expect(() =>
    propose("module", [...common, "--package", "core", "--depends", "packages/core/src/missing"], root),
  ).toThrow("Dependency does not exist");
});

test("accepts an explicit empty dependency list and requires an existing parent package", () => {
  const root = fixture();
  expect(propose("package", [...common, "--depends", "none"], root)).toContain('"packages/new-part": []');
  expect(() => propose("module", [...common, "--package", "missing", "--depends", "none"], root)).toThrow(
    "Package does not exist",
  );
});

test("rejects collisions and duplicate options", () => {
  const root = fixture();
  expect(() =>
    propose("package", ["--name", "core", "--owner", "team", "--purpose", "purpose", "--depends", "none"], root),
  ).toThrow("Target already exists");
  expect(() => propose("package", [...common, "--depends", "none", "--name", "other"], root)).toThrow(
    "Duplicate option",
  );
});
