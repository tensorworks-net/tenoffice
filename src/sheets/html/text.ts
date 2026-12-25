// The text of a cell on a page: runs with the space between them as a browser shows it, and as lines.
import { equal } from '../../core/equal.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { paragraph, type Block, type Inline } from '../../core/text/text.ts';
import type { CellFont } from '../model.ts';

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
  while (result.length && /[ \n]$/.test(result.at(-1)!.text!)) trimEnd(result, /(?<![ \n])[ \n]+$/);
  return result;
}

function trimEnd(runs: Inline[], what = /(?<! ) +$/): void {
  const last = runs.at(-1);
  if (!last) return;
  const text = last.text!.replace(what, '');
  if (text) runs[runs.length - 1] = { ...last, text };
  else runs.pop();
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
  if (!font) return {};
  return Object.fromEntries(Object.entries(font).filter(([key, value]) => !equal(value, around?.[key as keyof CellFont])));
}
