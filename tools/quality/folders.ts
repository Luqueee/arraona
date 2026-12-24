import { dirname } from "node:path";

const limit = 25;
const counts = new Map<string, number>();
for (const file of new Bun.Glob("{app,tools,tests}/**/*").scanSync({ onlyFiles: true })) {
  const folder = dirname(file);
  counts.set(folder, (counts.get(folder) ?? 0) + 1);
}
for (const [folder, count] of counts) {
  if (count <= limit) continue;
  console.error(`${folder}: ${count} files (maximum ${limit}). Split by responsibility.`);
  process.exitCode = 1;
}
