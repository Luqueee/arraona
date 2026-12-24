import { createScanner } from "typescript/ast/scanner";
import { SyntaxKind } from "typescript/ast";

// Scan tokens rather than matching source text, so comments and strings are not imports.
export function imports(source: string): string[] {
  const scanner = createScanner(true, undefined, source);
  const tokens: { text: string; value: string; kind: number }[] = [];
  let end = -1;
  for (;;) {
    const kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFile || scanner.getTokenEnd() <= end) break;
    end = scanner.getTokenEnd();
    tokens.push({ text: scanner.getTokenText(), value: scanner.getTokenValue(), kind });
  }
  return tokens.flatMap((token, i) => {
    if (token.kind !== SyntaxKind.StringLiteral) return [];
    const before = tokens[i - 1]?.text;
    if (before === "from" || before === "import") return [token.value];
    if (before === "(" && ["import", "require"].includes(tokens[i - 2]?.text ?? "")) return [token.value];
    return [];
  });
}
