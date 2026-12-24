import { dirname, basename } from "node:path";
import legacy from "./folder-limits.json";

const folders = new Map<string, Set<string>>();
const exceptions = new Map(Object.entries(legacy));
function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}

const sources = new Bun.Glob("{apps/*/src,packages/*/src,packages/*/tests,tools,tests}/**/*");
for (const file of sources.scanSync({ onlyFiles: true })) {
  if (file.includes("/__pycache__/") || file.endsWith(".pyc")) continue;
  if (!file.split("/").every((name) => /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(name)))
    fail(`${file}: expected kebab-case`);
  const root = file
    .split("/")
    .slice(0, /^(apps|packages)\//.test(file) ? 3 : 1)
    .join("/");
  let entry = file;
  while (entry !== root) {
    const parent = dirname(entry);
    const children = folders.get(parent) ?? new Set<string>();
    children.add(basename(entry) + (entry === file ? "" : "/"));
    folders.set(parent, children);
    entry = parent;
  }
}
for (const [dir, entries] of folders) {
  const subfolders = [...entries].filter((name) => name.endsWith("/")).length;
  const depth = dir.split("/").length - (/^(apps|packages)\//.test(dir) ? 3 : 1);
  const counts = [entries.size - subfolders, subfolders, entries.size, depth];
  const limits = exceptions.get(dir) ?? [8, 6, 10, 4];
  if (counts.some((n, i) => n > limits[i]!)) fail(`${dir}: files/directories/entries/depth ${counts} exceed ${limits}`);
}
