// The areas of headers and footers. In OpenDocument they stand between the margin of the page and the cells, as high as they
// have to be and at least as high as they say, with the text in the middle of them. A sheet of ours says how far from the edge
// of the paper the text begins, and how far the cells.
import { entryOf } from '../../core/entries.ts';
import { length, round, toLength, type Attributes } from '../../core/odf/values.ts';
import { parseHeader, type HeaderRun } from '../layout/print/header-footer.ts';
import type { PageSetup } from '../model.ts';

export type HeaderFooter = NonNullable<PageSetup['headerFooter']>;
export type Kind = 'header' | 'footer';
export interface Place {
  readonly text: number;                   // from the edge of the paper
  readonly cells: number;
}

const LINE = 1.117;                        // the height of a line, in sizes of its font
const LEAST = 21.26;                       // 0.75 cm, with the gap, where a file has no such properties
const GAP = 7.09;                          // 0.25 cm

function linesHeight(runs: readonly HeaderRun[], usual: number): number {
  const lines = [0];
  for (const run of runs) {
    const size = run.font.size ?? usual, more = 'text' in run ? run.text.split(/\r\n|\r|\n/).length - 1 : 0;
    lines[lines.length - 1] = Math.max(lines.at(-1)!, size);
    for (let i = 0; i < more; i++) lines.push(size);
  }
  return runs.length ? lines.reduce((sum, size) => sum + size * LINE, 0) : 0;
}

// How high the texts of all headers, or footers, are at the most. `usual`: the size of text that has none.
export function textHeight(texts: HeaderFooter | undefined, kind: Kind, usual = 10): number {
  const suffix = kind === 'header' ? 'Header' : 'Footer', sources = [texts?.[`odd${suffix}`], texts?.[`even${suffix}`], texts?.[`first${suffix}`]];
  return Math.max(usual * LINE, ...sources.flatMap((source) => (source ? Object.values(parseHeader(source)).map((runs) => linesHeight(runs, usual)) : [])));
}

const gapName = (kind: Kind): string => (kind === 'header' ? 'fo:margin-bottom' : 'fo:margin-top');

// How high the area is, and how far down in it the text begins.
function measure(kind: Kind, attributes: Attributes | undefined, text: number): readonly [height: number, inset: number] {
  const least = length(attributes?.['fo:min-height'] ?? attributes?.['svg:height']) ?? LEAST, gap = length(entryOf(attributes, gapName(kind))) ?? (attributes ? 0 : GAP);
  const line = length(attributes?.['fo:border']?.split(' ')[0]) ?? 0, inset = line + (length(attributes?.['fo:padding']) ?? 0);
  const grows = attributes?.['svg:height'] === undefined, height = Math.max(least + 2 * line, grows ? text + 2 * inset + gap : 0);
  return [height, inset + Math.max(0, (height - gap - 2 * inset - text) / 2)];
}

// `margin`: of the page. Areas become smaller with a sheet that is printed smaller, margins do not.
export function placeOf(kind: Kind, attributes: Attributes | undefined, margin: number, text: number, scale: number): Place {
  const [height, inset] = measure(kind, attributes, text);
  return { text: round(margin + inset * scale, 2), cells: round(margin + height * scale, 2) };
}

// The margin with which an area with these attributes has its text and the cells where they belong, if there is one.
export function marginOf(kind: Kind, attributes: Attributes, place: Place, text: number, scale: number): number | undefined {
  const [height, inset] = measure(kind, attributes, text), margin = place.text - inset * scale;
  return margin >= 0 && Math.abs(margin + height * scale - place.cells) < 0.03 ? margin : undefined;
}

// An area that begins with its text, and has some room to spare for fonts with higher lines. What is left goes to the gap.
export function areaFor(kind: Kind, place: Place, text: number, scale: number): { readonly margin: number; readonly attributes: Attributes } {
  const whole = Math.max(place.cells - place.text, 0) / scale, wanted = Math.min(text / 10, place.text / scale), spare = whole >= text + wanted ? wanted : 0, height = whole + spare;
  const attributes = { 'fo:min-height': toLength(height), 'fo:margin-left': '0pt', 'fo:margin-right': '0pt', [gapName(kind)]: toLength(Math.max(height - text - 2 * spare, 0)) };
  return { margin: place.text - spare * scale, attributes };
}

export const isSameArea = (a: Attributes, b: Attributes): boolean => Object.keys({ ...a, ...b }).every((name) => entryOf(a, name) === entryOf(b, name));
