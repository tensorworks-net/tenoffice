// Compares Word files with LibreOffice's OpenDocument versions of them, <directory>/x.docx with x.odt: what each paragraph
// looks like after all styles should be the same in both. Prints how often each property agrees, and examples of where not.
//   node test/odt.pairs.ts <directory> [--name part] [--examples 3]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { equal } from '../src/core/equal.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import { docx } from '../src/word/docx/index.ts';
import type { Table, WordDocument } from '../src/word/model.ts';
import { odt } from '../src/word/odt/index.ts';
import { labelsOf, resolveParagraph, resolveRun } from '../src/word/resolve/index.ts';

const { values, positionals: [directory = '.'] } = parseArgs({ allowPositionals: true, options: { name: { type: 'string', default: '' }, examples: { type: 'string', default: '3' }, only: { type: 'string', default: '' } } });

interface Line { readonly text: string; readonly look: Readonly<Record<string, unknown>> }

const near = (value: unknown): unknown => (typeof value === 'number' ? Math.round(value) : Array.isArray(value) ? value.map(near) : typeof value === 'object' && value ? Object.fromEntries(Object.entries(value).map(([key, of]) => [key, near(of)])) : value);

// What is as good as absent
const usual = (value: unknown): unknown => (value === 0 || value === false || value === 'start' || equal(value, { multiple: 1 }) || (typeof value === 'object' && value && (value as { style?: string }).style === 'none') ? undefined : value);

function linesOf(document: WordDocument): Line[] {
  const lines: Line[] = [];
  const visit = (text: RichText): void => {
    const labels = labelsOf(document, text);
    text.blocks.forEach((block, index) => {
      if (block.type === 'table') for (const row of (block as unknown as Table).rows) for (const cell of row.cells) if (cell.props.merge !== 'continue') visit(cell.content);
      if (!isParagraph(block)) return;
      const shown = block.content.filter(({ props }) => !props.deleted).map(({ text: own }) => own ?? '').join('').replace(/[\f\x0e\xad]/g, '').trim();
      if (!shown) return;
      const resolved = resolveParagraph(document, block.props), first = block.content.find(({ text: own }) => own?.trim()), { props } = resolved as unknown as { props: Record<string, unknown> };
      const run = resolveRun(document, first?.props ?? {}, resolved) as unknown as { style: Record<string, unknown>; props: Record<string, unknown> };
      const look: Record<string, unknown> = {};
      for (const key of ['align', 'indentStart', 'indentEnd', 'indentFirst', 'spaceBefore', 'spaceAfter', 'lineSpacing', 'keepWithNext', 'pageBreakBefore', 'outlineLevel', 'contextualSpacing', 'borderTop', 'borderBottom']) look[key] = usual(near(props[key]));
      look['label'] = labels.paragraphs.get(index)?.text;
      for (const [key, value] of Object.entries(run.style ?? run)) if (!/hyphen|language|kern|features|script|complex/i.test(key)) look[`run ${key}`] = usual(near(value));
      lines.push({ text: shown, look });
    });
  };
  visit(document.body);
  return lines;
}

const agree = new Map<string, [number, number]>(), examples = new Map<string, string[]>();
const errors = new Map<string, string[]>();
let pairs = 0, texts = 0, matched = 0;
for (const name of readdirSync(directory).filter((file) => file.endsWith('.docx') && file.includes(values.name))) {
  const other = join(directory, name.replace(/docx$/, 'odt'));
  if (!existsSync(other)) continue;
  try {
    const [a, b] = [await docx.read!(new Uint8Array(readFileSync(join(directory, name)))), await odt.read!(new Uint8Array(readFileSync(other)))] as [WordDocument, WordDocument], [one, two] = [linesOf(a), linesOf(b)];
    pairs++;
    texts += one.length;
    let at = 0;
    for (const line of one) {
      const found = two.findIndex(({ text }, i) => i >= at && i < at + 30 && text === line.text);
      if (found < 0) {
        examples.set('text', [...(examples.get('text') ?? []), `${name}: ${JSON.stringify(line.text.slice(0, 80))} ≠ ${JSON.stringify(two[at]?.text.slice(0, 80))}`]);
        continue;
      }
      at = found + 1;
      matched++;
      for (const key of new Set([...Object.keys(line.look), ...Object.keys(two[found]!.look)])) {
        const count = agree.get(key) ?? [0, 0], same = equal(line.look[key], two[found]!.look[key]);
        agree.set(key, [count[0] + (same ? 1 : 0), count[1] + 1]);
        if (!same) examples.set(key, [...(examples.get(key) ?? []), `${name}: ${JSON.stringify(line.look[key])} ≠ ${JSON.stringify(two[found]!.look[key])} in ${JSON.stringify(line.text.slice(0, 50))}`]);
      }
    }
  } catch (error) {
    const message = (error as Error).stack?.split('\n').slice(0, 3).join(' ').slice(0, 300) ?? '';
    errors.set(message, [...(errors.get(message) ?? []), name]);
  }
}
for (const [message, names] of errors) console.log(`${names.length} × ${message}: ${names[0]}`);
console.log(`${pairs} pairs, ${matched} of ${texts} paragraphs found`);
const step = <T>(all: readonly T[], count: number): T[] => all.filter((_, i) => i % Math.max(1, Math.floor(all.length / count)) === 0).slice(0, count);
for (const [key, [same, all]] of [...agree].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1])) if (same < all && key.includes(values.only)) console.log(`${((same / all) * 100).toFixed(1)}% ${key} (${all - same} differ)\n      ${step(examples.get(key) ?? [], Number(values.examples)).join('\n      ')}`);
console.log(`text\n      ${step(examples.get('text') ?? [], 12).join('\n      ')}`);
