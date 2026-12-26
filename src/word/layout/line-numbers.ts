// The numbers beside lines, counted through the document, or anew on each page or in each section.
import { sectionOf } from '../model.ts';
import type { Context } from './context.ts';
import type { Band, LineNumber, PageStart } from './types.ts';

const BESIDE = 18, BESIDE_COLUMNS = 9;     // how far from the text they stand if the section does not say, which 0 means as well: a file of Word

export function numberLines(context: Context, bands: readonly Band[], last: number,
  next: PageStart | undefined): { readonly lineNumbers: readonly LineNumber[]; readonly next?: PageStart } {
  const lineNumbers: LineNumber[] = [];
  let count = last;
  for (const [i, { section, columns }] of bands.entries()) {
    const rules = section.props.lineNumbers;
    if (!rules) continue;
    const { count: columnCount = 1 } = section.props.columns ?? {}, usual = columnCount > 1 ? BESIDE_COLUMNS : BESIDE;
    const distance = context.source.document.settings.textRules === 'writer' ? rules.distance ?? usual : rules.distance || usual;
    // What `start` says is how many are passed over before the first ([MS-OI29500] 2.1.215).
    if ((rules.restart ?? 'page') === 'page'
      || (rules.restart === 'section' && context.source.sections.starts[section.index] === columns[0]!.from.block
      && !columns[0]!.from.offset)) {
      if (i === 0 || rules.restart === 'section') count = rules.start ?? 0;
    }
    for (const column of columns) {
      for (const block of column.blocks) {
        if (block.type !== 'paragraph' || block.format.props.suppressLineNumbers) continue;
        if (sectionOf(block.format.props) && !block.layout.lines.at(-1)!.end) continue; // it is only where the section ends
        const top = column.y + block.y + block.textTop - block.layout.lines[block.first]!.top;
        for (const line of block.layout.lines.slice(block.first, block.last)) {
          count++;
          if (count % (rules.every || 1) === 0) lineNumbers.push({ x: column.x - distance,
            y: top + line.top + line.baseline, text: String(count) });
        }
      }
    }
  }
  return { lineNumbers, ...(next && { next: { ...next, lineNumber: count } }) };
}
