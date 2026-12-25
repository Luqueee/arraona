import { evaluatePromotion, evaluateUltra, type UltraScenario, type UltraSeries } from "../ultra-report";
import { compare } from "../benchmark-report";

type Evidence = { scenario: UltraScenario; runs: { visualEvidence: string[]; simulationParity: boolean }[] }[];

async function addEvidence(candidate: UltraSeries[], path: string) {
  const evidence: Evidence = await Bun.file(path).json();
  for (const entry of candidate) {
    const match = evidence.find((item) => item.scenario === entry.scenario);
    if (!match || match.runs.length !== entry.runs.length) throw new Error(`Missing evidence for ${entry.scenario}`);
    for (let index = 0; index < entry.runs.length; index++) {
      const supplied = match.runs[index]!;
      if (
        typeof supplied.simulationParity !== "boolean" ||
        !Array.isArray(supplied.visualEvidence) ||
        supplied.visualEvidence.length < 3 ||
        !(await Promise.all(supplied.visualEvidence.map((file) => Bun.file(file).exists()))).every(Boolean)
      )
        throw new Error(`Invalid evidence for ${entry.scenario} repetition ${index + 1}`);
      entry.runs[index]!.visualEvidence = supplied.visualEvidence;
      entry.runs[index]!.simulationParity = supplied.simulationParity;
    }
  }
}

async function validateEvidence(candidate: UltraSeries[]) {
  for (const entry of candidate) {
    for (const [index, run] of entry.runs.entries()) {
      if (
        run.complete &&
        (run.visualEvidence.length < 3 ||
          !(await Promise.all(run.visualEvidence.map((path) => Bun.file(path).exists()))).every(Boolean))
      )
        throw new Error(`Missing visual evidence for ${entry.scenario} repetition ${index + 1}`);
    }
  }
}

export async function evaluate(command: string, positional: string[], options: Record<string, string>) {
  const expected = command === "evaluate-ultra" ? 1 : 2;
  if (positional.length !== expected)
    throw new Error(
      "Usage: evaluate-ultra CANDIDATE.json | promote-ultra BASE.json CANDIDATE.json --target track|city-day|city-night --interleaved true --visual-parity true --simulation-parity true [--output FILE]",
    );
  const candidate: UltraSeries[] = await Bun.file(positional[expected - 1]!).json();
  if (options.evidence) await addEvidence(candidate, options.evidence);
  await validateEvidence(candidate);
  const visual = options["visual-parity"] === "true";
  const simulation = options["simulation-parity"] === "true";
  let result;
  if (command === "evaluate-ultra") result = evaluateUltra(candidate, visual, simulation);
  else {
    const target = options.target;
    if (target !== "track" && target !== "city-day" && target !== "city-night")
      throw new Error("Invalid target scenario");
    const base: UltraSeries[] = await Bun.file(positional[0]!).json();
    result = evaluatePromotion({
      base,
      candidate,
      target,
      visualParity: visual,
      simulationParity: simulation,
      interleaved: options.interleaved === "true",
    });
  }
  const json = JSON.stringify(result, null, 2) + "\n";
  if (options.output) await Bun.write(options.output, json);
  else process.stdout.write(json);
}

export async function compareReports(positional: string[], options: Record<string, string>) {
  if (positional.length !== 2) throw new Error("Usage: compare BASE.json CANDIDATE.json [--output FILE]");
  const result = compare(
    await Bun.file(positional[0]!).json(),
    await Bun.file(positional[1]!).json(),
    options["allow-mode-difference"] === "true",
  );
  const json = JSON.stringify(result, null, 2) + "\n";
  if (options.output) await Bun.write(options.output, json);
  else process.stdout.write(json);
}
