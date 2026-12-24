import limits from "./lint-limits.json";

interface Diagnostic {
  filename: string;
  severity: string;
  code: string;
  message: string;
  labels: { span: { line: number } }[];
}

const result = Bun.spawnSync(["oxlint", "--format", "json"], { stderr: "inherit" });
if (result.exitCode !== 0) process.exitCode = 1;
const report: { diagnostics: Diagnostic[] } = JSON.parse(result.stdout.toString());
const budgets = new Map<string, number[]>(Object.entries(limits));
const constrained = /^eslint\((complexity|max-depth|max-params|max-lines|max-lines-per-function)\)$/;
let regressions = 0;
for (const issue of report.diagnostics) {
  const { filename, code, message } = issue;
  if (constrained.test(code)) {
    const value = Number(message.match(/(?:complexity of |\()(\d+)/)?.[1]);
    const remaining = budgets.get(`${filename}:${code}`);
    // Consume the smallest fitting allowance. An existing large function cannot exempt an entire file.
    const slot = remaining?.findIndex((limit) => limit >= value) ?? -1;
    if (remaining && slot >= 0 && issue.severity !== "error") {
      remaining.splice(slot, 1);
      continue;
    }
    regressions++;
  }
  console.error(`${filename}:${issue.labels[0]?.span.line} ${issue.severity} ${code}: ${message}`);
}
if (regressions) process.exitCode = 1;
console.log(`Oxlint: ${report.diagnostics.length} diagnostics, ${regressions} new limit violations`);
