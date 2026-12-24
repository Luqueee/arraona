import { analyze, type Registry } from "./analyze";
import { moduleDependencies, workspaceDependencies } from "./registry";

const result = analyze(process.cwd(), { workspaces: workspaceDependencies, modules: moduleDependencies });
function printGraph(title: string, graph: Registry) {
  console.log(`${title}:`);
  for (const [node, dependencies] of Object.entries(graph).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${node}${dependencies.length ? ` -> ${[...dependencies].sort().join(", ")}` : ""}`);
  }
}
printGraph("Workspace imports", result.workspaceEdges);
printGraph("Module imports", result.moduleEdges);
if (result.errors.length) {
  console.error(result.errors.join("\n"));
  process.exitCode = 1;
}
