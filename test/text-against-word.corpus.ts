// Compares where our lines end with Word itself. Where Word had begun a page within a paragraph it left a mark in the file
// (w:lastRenderedPageBreak), so a line begins there. The paragraph is laid out by itself: it does not matter whether we
// begin the page at the same line. Counted are files last saved by Word, in fonts that the lab has with the same widths.
//
//   ./dev node test/text-against-word.corpus.ts [part of a path] [--sample 500] [--seconds 600] [--show 40] [--squeeze no]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { layoutParagraph, type LayoutParagraph } from '../src/core/text/layout.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { isParagraph } from '../src/core/text/text.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { ParagraphFragment } from '../src/word/layout/types.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';
import { index } from '../tools/lab-fonts.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true,
  options: { sample: { type: 'string' }, show: { type: 'string' }, squeeze: { type: 'string' }, seconds: { type: 'string' } } });
const same = new Set([...Object.keys(index.families),
  ...Object.entries(index.aliases).filter(([, { kind }]) => kind === 'metric').map(([name]) => name)].map((name) =>
  name.toLowerCase()));

const unescape = (text: string): string =>
  text.replace(/&(lt|gt|amp|quot|apos);/g,
  (_, name: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[name]!).replace(/&#(x?)([\da-f]+);/gi,
  (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)));
const clean = (text: string): string => text.replace(/[\s\p{C}\u00ad]/gu, '');

// The paragraphs outside of tables and boxes that have a mark with text on both sides: that text, without spaces.
function marked(xml: string): { before: string; after: string }[] {
  const found: { before: string; after: string }[] = [];
  const body = xml.replace(/<w:(tbl|txbxContent)>.*?<\/w:\1>|<mc:Fallback>.*?<\/mc:Fallback>/gs, '');
  for (const [paragraph] of body.matchAll(/<w:p[ >](?:(?!<w:p[ >]).)*?<\/w:p>/gs)) {
    const parts = paragraph.split(/<w:lastRenderedPageBreak\s*\/>/);
    for (let i = 1; i < parts.length; i++) {
      const textOf = (list: readonly string[]) =>
        clean(list.map((part) => [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(([, text]) =>
        unescape(text!)).join('')).join(''));
      if (/<w:br w:type="(page|column)"\s*\/>(?!.*<w:t[ >])/s.test(parts[i - 1]!)) continue;       // someone's own break
      const before = textOf(parts.slice(0, i)), after = textOf(parts.slice(i));
      if (before && after) found.push({ before, after });
    }
  }
  return found;
}

interface Outcome { readonly right: boolean; readonly kind: string; readonly text: string }

async function check(path: string): Promise<Outcome[]> {
  const data = new Uint8Array(readFileSync(path));
  if (!isZip(data) || data.length > 8e6) return [];
  const files = readZip(data), decode = (name: string): string => new TextDecoder().decode(files.get(name)?.read()),
    xml = decode('word/document.xml');
  if (!/<Application>Microsoft (Office )?Word<\/Application>/.test(decode('docProps/app.xml')) || xml.length > 2e7
    || /<w:(?:ins|del|moveFrom|moveTo) /.test(xml)) return [];
  const marks = marked(xml);
  if (!marks.length) return [];
  const document = await docx.read!(data, {}), layout = layoutDocument(document, { fonts, markup: 'final' }).finish();

  // The paragraphs by their text, each with the width it was laid out in, but for those beside something that floats.
  const paragraphs = new Map<string, { readonly paragraph: LayoutParagraph; readonly width: number }>();
  for (const { bands } of layout.pages) {
    for (const { columns } of bands) {
      for (const { blocks, floats } of columns) {
        if (floats.length) continue;
        for (const block of blocks) if (block.type === 'paragraph') { const { layout: { paragraph },
          width } = block as ParagraphFragment; paragraphs.set(clean(textOf(paragraph)), { paragraph, width }); }
      }
    }
  }
  if (!document.body.blocks.some(isParagraph)) return [];
  const outcomes: Outcome[] = [];
  for (const { before, after } of marks) {
    const found = paragraphs.get(before + after);
    if (!found) continue;
    const { width } = found, paragraph: LayoutParagraph = values.squeeze === 'no'
      ? { ...found.paragraph, compatibility: { ...found.paragraph.compatibility, shrinkSpaces: false } } : found.paragraph;
    const families = new Set(paragraph.inlines.flatMap(({ style }) =>
      [style.font.latin, ...(/[^\u0000-\u024f\u2000-\u206f]/.test(before + after)
      ? [style.font.eastAsian ?? '', style.font.complex ?? ''] : [])]).filter(Boolean));
    if ([...families].some((family) => !same.has(family.toLowerCase()))) continue;
    const { lines } = layoutParagraph(paragraph, { fonts, width }), text = textOf(paragraph);
    const right = lines.some(({ start }) => clean(text.slice(0, start)) === before);
    const { align = 'start', compatibility, grid } = paragraph,
      script = /[\u3000-\u9fff\uac00-\ud7a3]/.test(text) ? 'East Asian' : /[\u0590-\u07ff]/.test(text) ? 'right to left' : 'other';
    const line = lines.findLast(({ start }) => clean(text.slice(0, start)).length <= before.length)!;
    const at = clean(text.slice(0, line.start)).length;
    outcomes.push({ right, kind: `${script}, ${align === 'justify' ? `justified${compatibility?.shrinkSpaces ? ' in 2013' : ''}` : 'not justified'}`,
      text: `${[...families].join()} ${paragraph.mark.size} in ${width.toFixed(1)}${grid ? ' grid' : ''}, line ${lines.indexOf(line) + 1} of ${lines.length}\n         Word …${before.slice(-28)} | ${after.slice(0, 28)}…\n         ours "${text.slice(line.start, line.end)}" ${at < before.length ? `begins ${before.length - at} letters before` : ''}` });
  }
  return outcomes;
}

const textOf = ({ inlines }: LayoutParagraph): string =>
  inlines.map((inline) => ('text' in inline ? inline.text : '\ufffc')).join('');

// In the order of their hashes, so that what was seen when time is up is a fair sample.
const documents = (await corpus()).filter(({ format, path, password }) => format === 'docx' && !password && path.includes(wanted))
  .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, Number(values.sample ?? Infinity));
const tally = new Map<string, { right: number; count: number }>(), until = Date.now() + 1000 * Number(values.seconds ?? Infinity);
let seen = 0, failed = 0, shown = 0;
for (const { path } of documents) {
  if (Date.now() > until) break;
  seen++;
  try {
    for (const { right, kind, text } of await check(join(LAB, 'corpus', path))) {
      const entry = tally.get(kind) ?? { right: 0, count: 0 };
      tally.set(kind, entry);
      entry.count++;
      if (right) entry.right++;
      else if (shown++ < Number(values.show ?? 25)) console.log(`${kind}: ${path}\n         ${text}`);
    }
  } catch { failed++; }
}
console.log(`${seen} files of ${documents.length}, ${failed} of them failed`);
for (const [kind, { right, count }] of [...tally].sort()) {
  console.log(`${kind.padEnd(34)}${right} of ${count} lines begin where Word's do (${((100 * right) / count).toFixed(1)}%)`);
}
