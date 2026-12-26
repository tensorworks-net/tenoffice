// The text of a cell on a page: runs with the space between them as a browser shows it, and as lines.
import { equal } from '../../core/equal.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { paragraph, type Block, type Inline } from '../../core/text/text.ts';
import type { CellFont } from '../model.ts';

export const KEPT = '\ufdd0';               // a blank that is seen wherever it is. No text has this character

// Without space at the ends of lines, and with neighbors that look the same as one.
export function tidy(runs: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  let before = '\n';
  for (const { text, props = {} } of runs) {
    let own = before === ' ' || before === '\n' ? text!.replace(/^ +/, '') : text!;
    own = own.replace(/(?:(?<! ) +)?\n */g, '\n');
    if (own[0] === '\n') trimEnd(result);
    if (!own) continue;
    before = own.at(-1)!;
    const last = result.at(-1);
    if (last && equal(last.props, props)) result[result.length - 1] = { text: last.text! + own, props };
    else result.push({ text: own, props });
  }
  while (result.length && /[ \xa0\n\ufdd0]$/.test(result.at(-1)!.text!)) trimEnd(result, /(?<![ \xa0\n\ufdd0])[ \xa0\n\ufdd0]+$/);
  return result.map((run) => (run.text!.includes(KEPT) ? { ...run, text: run.text!.replaceAll(KEPT, ' ') } : run));
}

function trimEnd(runs: Inline[], what = /(?<! ) +$/): void {
  const last = runs.at(-1);
  if (!last) return;
  const text = last.text!.replace(what, '');
  if (text) runs[runs.length - 1] = { ...last, text };
  else runs.pop();
}

// The runs with the spaces that the text really has; undefined if this is another text.
export function spacedAs(runs: readonly Inline[], real: string): Inline[] | undefined {
  const result: Inline[] = [];
  let at = 0;
  for (const [i, { text, props = {} }] of runs.entries()) {
    const from = at;
    for (const letter of text!.replace(/\s+/g, '')) {
      while (/\s/.test(real[at] ?? '')) at++;
      if (!real.startsWith(letter, at)) return undefined;
      at += letter.length;
    }
    // Of the spaces between two runs, this one has as many as it ends with, or all if the next one begins with none
    let spaces = text!.length - text!.trimEnd().length;
    if (spaces && !/^\s/.test(runs[i + 1]?.text ?? '')) spaces = Infinity;
    for (; spaces > 0 && /\s/.test(real[at] ?? ''); spaces--) at++;
    if (at > from) result.push({ text: real.slice(from, at), props });
  }
  const last = result.at(-1);
  if (!last || real.slice(at).trim()) return undefined;
  return [...result.slice(0, -1), { ...last, text: last.text! + real.slice(at) }];
}

export function linesOf(runs: readonly Inline[]): Block[] {
  const lines: Inline[][] = [[]];
  for (const { text, props } of runs) {
    text!.split('\n').forEach((line, i) => {
      if (i) lines.push([]);
      if (line) lines.at(-1)!.push({ text: line, props: props ?? {} });
    });
  }
  return lines.map((line) => paragraph(line));
}

export function differences(font: CellFont | undefined, around: CellFont | undefined): CharacterProps {
  // Letters in a bold cell may be told not to be.
  const plain = { ...(around?.bold && { bold: false }), ...(around?.italic && { italic: false }) };
  return Object.fromEntries(Object.entries({ ...plain, ...font }).filter(([key, value]) => !equal(value, around?.[key as keyof CellFont])));
}
