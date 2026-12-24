import { resolve } from "node:path";
import { propose } from "./proposal";

const [kind, ...args] = process.argv.slice(2);
if (kind !== "package" && kind !== "module") {
  console.error(
    "Usage: bun tools/scaffold/cli.ts <package|module> --name <kebab-case> --owner <owner> --purpose <purpose> --depends <comma-separated paths|none> [--package <package-name>]",
  );
  process.exitCode = 1;
} else {
  try {
    console.log(propose(kind, args, resolve(import.meta.dir, "../..")));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
