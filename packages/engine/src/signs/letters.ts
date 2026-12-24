// Shared by the worker of the cells and the page: no DOM and no three.js here.

/** From the pavement to the middle of a plaque, metres: over the signs of the shops and under the first balcony. */
export const PLAQUE_HEIGHT = 3.95;

/** Letters of the plaques, a square each on a sheet of SHEET_ROW by SHEET_ROW. */
export const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁÈÉÍÏÒÓÚÜÇÑ0123456789'-.·,()/&ªÖ";
export const SHEET_ROW = 8;
/** Side of a square in heights of the font. */
export const SQUARE = 1.3;

/** Width of each, in hundredths of the height of the font: Sofia Sans Semi Condensed, bold. */
const WIDTHS = [
  56, 56, 61, 62, 52, 50, 63, 64, 26, 26, 59, 47, 75, 64, 62, 54, 62, 58, 54, 52, 62, 58, 83, 55, 54, 53, 56, 56, 52,
  52, 26, 26, 62, 62, 62, 62, 61, 64, 57, 46, 52, 54, 55, 52, 56, 52, 56, 57, 20, 46, 26, 27, 26, 27, 27, 38, 64, 38,
  62,
];
const SPACE = 0.22;
export const widthOf = (letter: string): number => {
  const i = LETTERS.indexOf(letter);
  return i < 0 ? SPACE : WIDTHS[i]! / 100;
};

const NAME = /^(Gran Via|\S+)\s+(de la |de les |dels |del |de (?!l'))?(.+)$/i;
/** Longest name that stays in one line. */
const LONG = 15;

/** "Carrer de la Indústria" as the plaques have it: what it is, the article, and the name in one or two lines. */
export function linesOf(name: string): string[] {
  const [, kind, article = "", rest] = NAME.exec(name.replaceAll("’", "'")) ?? [null, name, "", ""];
  const lines = [kind!, article.trim()];
  const words = rest!.split(" ");
  if (rest!.length > LONG && words.length > 1) {
    // Where the two halves come out most alike.
    const halves = words
      .slice(1)
      .map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")] as const);
    lines.push(
      ...halves.reduce((a, b) => (Math.max(...a.map((h) => h.length)) <= Math.max(...b.map((h) => h.length)) ? a : b)),
    );
  } else lines.push(rest!);
  return lines.filter(Boolean).map((l) => l.toUpperCase());
}
