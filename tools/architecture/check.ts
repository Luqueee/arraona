import { analyze } from "./analyze";
import { moduleDependencies, workspaceDependencies } from "./registry";

const result = analyze(process.cwd(), { workspaces: workspaceDependencies, modules: moduleDependencies });
if (result.errors.length) {
  console.error(result.errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Architecture boundaries are valid.");
}
