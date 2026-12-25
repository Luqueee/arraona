import { runUltra } from "./benchmark/ultra-run";
import { compareReports, evaluate } from "./benchmark/evaluate";
import { run } from "./benchmark/run";

function parseArgs(args: string[]) {
  const command = args.shift();
  const positional: string[] = [],
    options: Record<string, string> = {};
  while (args.length) {
    const arg = args.shift()!;
    if (!arg.startsWith("--")) positional.push(arg);
    else if (arg === "--external" || arg === "--allow-mode-difference") options[arg.slice(2)] = "true";
    else {
      const value = args.shift();
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      options[arg.slice(2)] = value;
    }
  }
  return { command, positional, options };
}

async function main(args: string[]) {
  const { command, positional, options } = parseArgs(args);
  if (command === "run-ultra") return runUltra(options);
  if (command === "evaluate-ultra" || command === "promote-ultra") return evaluate(command, positional, options);
  if (command === "compare") return compareReports(positional, options);
  if (command !== "run")
    throw new Error(
      "Usage: run --scene track|city --revision LABEL --output FILE [--root apps/web/build/client] [--repeat 3] [--count 600] [--warmup 120] [--external]",
    );
  return run(options);
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
