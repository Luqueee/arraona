import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { imports } from "./imports";
import { checkClientBoundary } from "./client";

export type Registry = Record<string, readonly string[]>;
export interface Policy {
  workspaces: Registry;
  modules: Registry;
}
export interface Analysis {
  errors: string[];
  workspaceEdges: Registry;
  moduleEdges: Registry;
}

const slash = (path: string) => path.split(sep).join("/");
const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

export function cycles(graph: Registry): string[][] {
  const state = new Map<string, number>();
  const stack: string[] = [];
  const found: string[][] = [];
  function visit(node: string) {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph[node] ?? []) {
      if (!(next in graph)) continue;
      if (state.get(next) === 1) found.push([...stack.slice(stack.indexOf(next)), next]);
      else if (!state.has(next)) visit(next);
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const node of Object.keys(graph).sort()) if (!state.has(node)) visit(node);
  return found;
}

function directories(root: string, path: string): string[] {
  const absolute = join(root, path);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${path}/${entry.name}`);
}

type Manifest = { name: string; [group: string]: unknown };
type ImportTarget = { path: string; deep: boolean };

class ArchitectureAnalysis {
  readonly errors: string[] = [];
  readonly workspaceEdges: Record<string, string[]> = {};
  readonly moduleEdges: Record<string, string[]> = {};
  readonly names = new Map<string, string>();
  readonly manifests = new Map<string, Manifest>();
  readonly workspaces: string[];
  readonly modules: string[];

  constructor(
    readonly root: string,
    readonly policy: Policy,
  ) {
    this.workspaces = [...directories(root, "apps"), ...directories(root, "packages")]
      .filter((dir) => existsSync(join(root, dir, "package.json")))
      .sort();
    this.modules = this.workspaces
      .filter((dir) => dir.startsWith("packages/"))
      .flatMap((dir) => directories(root, `${dir}/src`))
      .sort();
  }

  run(): Analysis {
    this.loadManifests();
    this.checkManifestDependencies();
    for (const module of this.modules) this.moduleEdges[module] = [];
    this.validateRegistry("workspace", this.policy.workspaces, this.workspaces);
    this.validateRegistry("module", this.policy.modules, this.modules);
    for (const module of this.modules) {
      if (!existsSync(join(this.root, module, "index.ts")))
        this.errors.push(`Module has no public index.ts: ${module}`);
    }
    for (const workspace of this.workspaces) this.scanWorkspace(workspace);
    this.reportCycles("workspace import", this.workspaceEdges);
    this.reportCycles("module import", this.moduleEdges);
    return { errors: this.errors, workspaceEdges: this.workspaceEdges, moduleEdges: this.moduleEdges };
  }

  loadManifests() {
    for (const workspace of this.workspaces) {
      const manifest: Manifest = JSON.parse(readFileSync(join(this.root, workspace, "package.json"), "utf8"));
      this.manifests.set(workspace, manifest);
      this.names.set(manifest.name, workspace);
      this.workspaceEdges[workspace] = [];
    }
  }

  checkManifestDependencies() {
    for (const [workspace, manifest] of this.manifests) {
      for (const group of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
        const dependencies = (manifest[group] ?? {}) as Record<string, string>;
        for (const name of Object.keys(dependencies)) this.checkManifestDependency(workspace, name);
      }
    }
  }

  checkManifestDependency(workspace: string, name: string) {
    const dependency = this.names.get(name);
    if (!dependency && name.startsWith("@arraona/"))
      this.errors.push(`${workspace}/package.json: unknown workspace dependency ${name}`);
    else if (dependency && !(this.policy.workspaces[workspace] ?? []).includes(dependency)) {
      this.errors.push(`${workspace}/package.json: workspace dependency not allowed: ${workspace} -> ${dependency}`);
    }
  }

  validateRegistry(label: string, graph: Registry, nodes: string[]) {
    const known = new Set(nodes);
    for (const node of nodes) if (!(node in graph)) this.errors.push(`${label} is not registered: ${node}`);
    for (const [node, deps] of Object.entries(graph)) {
      if (!known.has(node)) this.errors.push(`Unknown ${label} in registry: ${node}`);
      for (const dep of deps) this.validateRegistryEdge(label, node, dep, known);
    }
    this.reportCycles(`${label} dependency`, graph);
  }

  validateRegistryEdge(label: string, node: string, dep: string, known: Set<string>) {
    if (!known.has(dep)) this.errors.push(`Unknown ${label} dependency: ${node} -> ${dep}`);
    if (dep === node) this.errors.push(`Self dependency: ${node}`);
    if (label === "module" && node.split("/")[1] !== dep.split("/")[1]) {
      this.errors.push(`Module dependency crosses workspaces: ${node} -> ${dep}`);
    }
  }

  reportCycles(label: string, graph: Registry) {
    for (const cycle of cycles(graph)) this.errors.push(`${label} cycle: ${cycle.join(" -> ")}`);
  }

  scanWorkspace(workspace: string) {
    const glob = new Bun.Glob("**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}");
    for (const file of glob.scanSync({ cwd: join(this.root, workspace), onlyFiles: true })) {
      const path = `${workspace}/${slash(file)}`;
      if (/(^|\/)(node_modules|build|dist|\.react-router|\.turbo|coverage)\//.test(path) || path.endsWith(".d.ts"))
        continue;
      const fromModule = this.modules.find((module) => inside(path, module));
      for (const specifier of imports(readFileSync(join(this.root, path), "utf8"))) {
        this.checkImport(workspace, path, specifier, fromModule);
      }
    }
  }

  resolveImport(workspace: string, path: string, specifier: string): ImportTarget | undefined {
    if (specifier.startsWith("."))
      return { path: slash(relative(this.root, resolve(this.root, dirname(path), specifier))), deep: false };
    if (specifier.startsWith("~/") && workspace === "apps/web")
      return { path: `apps/web/src/${specifier.slice(2)}`, deep: false };
    if (!specifier.startsWith("@arraona/")) return undefined;
    const parts = specifier.split("/");
    const target = this.names.get(parts.slice(0, 2).join("/"));
    if (target) return { path: target, deep: parts.length > 2 };
    this.errors.push(`${path}: unknown workspace import ${specifier}`);
    return undefined;
  }

  checkImport(workspace: string, path: string, specifier: string, fromModule: string | undefined) {
    const target = this.resolveImport(workspace, path, specifier);
    this.checkServerLayer(workspace, path, specifier, target?.path);
    const violation = checkClientBoundary(path, specifier, target?.path);
    if (violation) this.errors.push(`${path}: ${violation}: ${specifier}`);
    if (!target) return;
    const toWorkspace = this.workspaces.find((candidate) => inside(target.path, candidate));
    if (!toWorkspace) return;
    if (toWorkspace !== workspace) {
      this.checkWorkspaceImport({ workspace, path, specifier, target, toWorkspace });
    } else if (fromModule) {
      this.checkModuleImport({ workspace, path, specifier, target: target.path, fromModule });
    }
  }

  checkServerLayer(workspace: string, path: string, specifier: string, target: string | undefined) {
    if (workspace !== "apps/server" || !/^apps\/server\/src\/(application|domain|ports)\//.test(path)) return;
    const infrastructure =
      specifier === "@arraona/database" ||
      specifier.startsWith("@arraona/database/") ||
      specifier === "bun:sqlite" ||
      specifier === "@colyseus" ||
      specifier.startsWith("@colyseus/");
    if (infrastructure || (target && inside(target, "apps/server/src/adapters"))) {
      this.errors.push(`${path}: server inner layer cannot import ${specifier}`);
    }
  }

  checkWorkspaceImport({
    workspace,
    path,
    specifier,
    target,
    toWorkspace,
  }: {
    workspace: string;
    path: string;
    specifier: string;
    target: ImportTarget;
    toWorkspace: string;
  }) {
    this.addEdge(this.workspaceEdges, workspace, toWorkspace);
    if (!(this.policy.workspaces[workspace] ?? []).includes(toWorkspace)) {
      this.errors.push(`${path}: workspace dependency not allowed: ${workspace} -> ${toWorkspace}`);
    }
    if (target.deep || target.path !== toWorkspace)
      this.errors.push(`${path}: workspace deep import is not allowed: ${specifier}`);
  }

  checkModuleImport({
    workspace,
    path,
    specifier,
    target,
    fromModule,
  }: {
    workspace: string;
    path: string;
    specifier: string;
    target: string;
    fromModule: string;
  }) {
    if (target === workspace) {
      this.errors.push(`${path}: module cannot import its workspace barrel: ${specifier}`);
      return;
    }
    const toModule = this.modules.find((module) => inside(target, module));
    if (toModule === fromModule && [fromModule, `${fromModule}/index`, `${fromModule}/index.ts`].includes(target)) {
      this.errors.push(`${path}: module cannot import its own barrel: ${specifier}`);
    } else if (toModule && toModule !== fromModule) {
      this.checkModuleEdge({ path, specifier, target, fromModule, toModule });
    } else if (
      !toModule &&
      (target === `${workspace}/src` || target === `${workspace}/src/index` || target === `${workspace}/src/index.ts`)
    ) {
      this.errors.push(`${path}: module cannot import its workspace barrel: ${specifier}`);
    }
  }

  checkModuleEdge({
    path,
    specifier,
    target,
    fromModule,
    toModule,
  }: {
    path: string;
    specifier: string;
    target: string;
    fromModule: string;
    toModule: string;
  }) {
    this.addEdge(this.moduleEdges, fromModule, toModule);
    if (!(this.policy.modules[fromModule] ?? []).includes(toModule)) {
      this.errors.push(`${path}: module dependency not allowed: ${fromModule} -> ${toModule}`);
    }
    if (target !== toModule && target !== `${toModule}/index` && target !== `${toModule}/index.ts`) {
      this.errors.push(`${path}: module deep import is not allowed: ${specifier}`);
    }
  }

  addEdge(graph: Record<string, string[]>, from: string, to: string) {
    if (!graph[from]!.includes(to)) graph[from]!.push(to);
  }
}

export function analyze(root: string, policy: Policy): Analysis {
  return new ArchitectureAnalysis(resolve(root), policy).run();
}
