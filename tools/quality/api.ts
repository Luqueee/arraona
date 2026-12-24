import { readFileSync, readdirSync } from "node:fs";
import approved from "./public-api.json";

// Package barrels contain named re-exports only. Moving their implementations is not an API change.
function surface(source: string) {
  const names: string[] = [];
  const rest = source.replace(/export\s+(type\s+)?\{([^}]*)\}\s+from\s+"[^"]+";/g, (_, type, list: string) => {
    for (const entry of list.split(",")) {
      const item = entry.trim();
      if (!item) continue;
      const name = item.split(/\s+/).at(-1);
      names.push(type || item.startsWith("type ") ? `type ${name}` : String(name));
    }
    return "";
  });
  if (rest.trim()) throw new Error(`Expected explicit named re-exports: ${rest.trim()}`);
  return names.sort();
}

const reports = new Map<string, string[]>(Object.entries(approved));
for (const dir of readdirSync("packages", { withFileTypes: true })) {
  if (!dir.isDirectory() || dir.name.startsWith(".")) continue;
  const file = `packages/${dir.name}/src/index.ts`;
  const actual = surface(readFileSync(file, "utf8"));
  const expected = reports.get(dir.name);
  if (!expected || !Bun.deepEquals(actual, expected)) {
    console.error(file, {
      added: actual.filter((x) => !expected?.includes(x)),
      removed: expected?.filter((x) => !actual.includes(x)),
    });
    process.exitCode = 1;
  }
  reports.delete(dir.name);
}
for (const name of reports.keys()) {
  console.error(`Missing public package: ${name}`);
  process.exitCode = 1;
}
