import { existsSync } from "node:fs";
import { resolve } from "node:path";

const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

type Kind = "package" | "module";

function parseOptions(kind: Kind, args: string[]) {
  const options = new Map<string, string>();
  const allowed = new Set(["name", "owner", "purpose", "depends", ...(kind === "module" ? ["package"] : [])]);
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!validOption(flag, value, allowed)) {
      throw new Error(`Invalid option: ${flag ?? "(missing)"}`);
    }
    const key = flag!.slice(2);
    if (options.has(key)) throw new Error(`Duplicate option: ${flag}`);
    options.set(key, value!);
  }
  for (const key of allowed) {
    if (!options.get(key)?.trim()) throw new Error(`Missing required option: --${key}`);
  }
  return options;
}

function validOption(flag: string | undefined, value: string | undefined, allowed: Set<string>) {
  return flag?.startsWith("--") && allowed.has(flag.slice(2)) && value && !value.startsWith("--");
}

function targetPath(kind: Kind, options: Map<string, string>, root: string) {
  const name = options.get("name")!;
  if (!kebabCase.test(name)) throw new Error("Name must be lowercase kebab-case.");
  const packageName = options.get("package");
  if (packageName && !kebabCase.test(packageName)) throw new Error("Package must be lowercase kebab-case.");
  const target = kind === "package" ? `packages/${name}` : `packages/${packageName}/src/${name}`;
  if (kind === "module" && !existsSync(resolve(root, `packages/${packageName}/package.json`))) {
    throw new Error(`Package does not exist: packages/${packageName}`);
  }
  if (existsSync(resolve(root, target))) throw new Error(`Target already exists: ${target}`);
  return target;
}

function parseDependencies(kind: Kind, rawDependencies: string, root: string) {
  const dependencies = rawDependencies === "none" ? [] : rawDependencies.split(",");
  const dependencyPattern =
    kind === "package"
      ? /^packages\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
      : /^packages\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/src\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  for (const dependency of dependencies) {
    if (!dependencyPattern.test(dependency)) throw new Error(`Invalid dependency path: ${dependency}`);
    if (!existsSync(resolve(root, dependency, kind === "package" ? "package.json" : "index.ts"))) {
      throw new Error(`Dependency does not exist or has no public entry: ${dependency}`);
    }
  }
  if (new Set(dependencies).size !== dependencies.length) throw new Error("Dependencies must be unique.");
  return dependencies;
}

export function propose(kind: Kind, args: string[], root: string): string {
  const options = parseOptions(kind, args);
  const target = targetPath(kind, options, root);
  const dependencies = parseDependencies(kind, options.get("depends")!, root);
  const registry = kind === "package" ? "workspaceDependencies" : "moduleDependencies";
  const entry = `  ${JSON.stringify(target)}: ${JSON.stringify(dependencies)},`;
  return [
    `Proposal for ${target}`,
    `Owner: ${options.get("owner")!.trim()}`,
    `Purpose: ${options.get("purpose")!.trim()}`,
    `Public entry: ${target}/${kind === "package" ? "src/index.ts" : "index.ts"}`,
    "",
    `Proposed ${registry} entry in tools/architecture/registry.ts:`,
    entry,
    "",
    "Review the responsibility, public API and dependencies before implementation. This proposal creates no files and authorizes no dependencies.",
  ].join("\n");
}
