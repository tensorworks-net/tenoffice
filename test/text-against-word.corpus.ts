// Compares where our lines end with Word itself. Where Word had begun a page within a paragraph it left a mark in the file
// (w:lastRenderedPageBreak), so a line begins there. The paragraph is laid out by itself: it does not matter whether we
// begin the page at the same line. Counted are files last saved by Word, in fonts that the lab has with the same widths,
// but for those that Word hyphenated by a dictionary of its own: these alone with --hyphens, to see how often it divides
// words where the patterns of TeX do.
//
//   ./dev node test/text-against-word.corpus.ts [part of a path] [--sample 500] [--seconds 600] [--show 40] [--squeeze no]
//     --again: only the files that had something to compare the last time; --lines: show all lines of the paragraph
//     --written japanese (several times): those in a script, by tools/corpus/scripts.ts; for East Asian text it also says
//     whether the line would begin there with one of our rules left out
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { layoutParagraph, type LayoutParagraph } from '../src/core/text/layout.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import type { Hyphenate } from '../src/core/text/hyphenation.ts';
import { isParagraph } from '../src/core/text/text.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { ParagraphFragment } from '../src/word/layout/types.ts';
import { LAB } from '../tools/corpus/source.ts';
import { writtenIn } from '../tools/corpus/scripts.ts';
import { corpus } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';
import { labHyphens } from '../tools/fonts/hyphens.ts';
import { index } from '../tools/lab-fonts.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true,
  options: { sample: { type: 'string' }, show: { type: 'string' }, squeeze: { type: 'string' }, seconds: { type: 'string' },
    again: { type: 'boolean' }, hyphens: { type: 'boolean' }, written: { type: 'string', multiple: true }, lines: { type: 'boolean' } } });
// As the application gets them from tools/fonts/pack.ts.
const hyphenate = values.hyphens ? labHyphens() : undefined;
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

interface Outcome { readonly right: boolean; readonly near: boolean; readonly kind: string; readonly text: string; readonly quiet?: boolean }

const HINTED = /[\xa1-\xff\u02b0-\u04ff\u2000-\u2bff\ue000-\uf8ff\ufb00-\ufb1c]/; // letters that a hint gives another font
const LEFT_OUT: Readonly<Record<string, (paragraph: LayoutParagraph) => Partial<LayoutParagraph>>> = {
  'if punctuation does not hang': () => ({ hangingPunctuation: false }), 'if it is not compressed': () => ({ compressPunctuation: false }),
  'with the same rules for every language': () => ({ lineBreakRules: undefined }), 'without any grid': () => ({ grid: undefined }),
  'if spaces are not balanced': ({ compatibility }) => ({ compatibility: { ...compatibility, balanceSpaces: false } }),
  'if they are so only beside letters of East Asia': ({ inlines }) => ({ inlines: inlines.map((one) => ('text' in one && one.style.font.hint && !HINTED.test(one.text)
    ? { ...one, style: { ...one.style, font: { ...one.style.font, hint: undefined } } } : one)) as LayoutParagraph['inlines'] }),
};

async function check(path: string): Promise<Outcome[]> {
  const data = new Uint8Array(readFileSync(path));
  if (!isZip(data) || data.length > 8e6) return [];
  const files = readZip(data), decode = (name: string): string => new TextDecoder().decode(files.get(name)?.read()),
    xml = decode('word/document.xml');
  if (!/<Application>Microsoft (Office )?Word<\/Application>/.test(decode('docProps/app.xml')) || xml.length > 2e7
    || /<w:(?:ins|del|moveFrom|moveTo) /.test(xml)) return [];
  if (/<w:autoHyphenation(?! w:val="(?:0|false|off)")/.test(decode('word/settings.xml')) !== (hyphenate !== undefined)) return [];
  const marks = marked(xml), balanced = /<w:balanceSingleByteDoubleByteWidth(?! w:val="(?:0|false|off)")/.test(decode('word/settings.xml'));
  if (!marks.length) return [];
  const document = await docx.read!(data, {}), layout = layoutDocument(document, { fonts, markup: 'final', ...(hyphenate && { hyphenate }) }).finish();

  // The paragraphs by their text, each with the width it was laid out in, but for those beside something that floats.
  const paragraphs = new Map<string, { readonly paragraph: LayoutParagraph; readonly widths: Set<number> }>();
  for (const { bands } of layout.pages) {
    for (const { columns } of bands) {
      for (const { blocks, floats } of columns) {
        if (floats.length) continue;
        for (const block of blocks) {
          if (block.type !== 'paragraph') continue;
          const { layout: { paragraph }, width } = block as ParagraphFragment, key = clean(textOf(paragraph));
          const found = paragraphs.get(key) ?? { paragraph, widths: new Set() };
          paragraphs.set(key, found);
          found.widths.add(width);                             // columns are not always equally wide
        }
      }
    }
  }
  if (!document.body.blocks.some(isParagraph)) return [];
  const outcomes: Outcome[] = [];
  for (const { before, after } of marks) {
    const found = paragraphs.get(before + after);
    if (!found) continue;
    const [width = 0] = found.widths, paragraph: LayoutParagraph = values.squeeze === 'no'
      ? { ...found.paragraph, compatibility: { ...found.paragraph.compatibility, shrinkSpaces: false } } : found.paragraph;
    const families = new Set(paragraph.inlines.flatMap(({ style }) =>
      // letters of East Asia are as wide as they are high in any font
      [style.font.latin, ...(/[\u0590-\u0dff]/.test(before + after) ? [style.font.complex ?? ''] : [])]).filter(Boolean));
    if ([...families].some((family) => !same.has(family.toLowerCase()))) continue;
    const { lines } = layoutParagraph(paragraph, { fonts, width }), text = textOf(paragraph);
    const breaksIn = (wide: number): boolean =>
      layoutParagraph(paragraph, { fonts, width: wide }).lines.some(({ start }) => clean(text.slice(0, start)) === before);
    const right = [...found.widths].some(breaksIn);
    const { align = 'start', compatibility, grid } = paragraph,
      script = /[\u3000-\u9fff\uac00-\ud7a3]/.test(text) ? 'East Asian' : /[\u0590-\u07ff]/.test(text) ? 'right to left' : 'other';
    if (script === 'East Asian') {
      const without = Object.entries(LEFT_OUT).map(([name, leave]) => [name, layoutParagraph({ ...paragraph, ...leave(paragraph) }, { fonts, width }).lines.some(({ start }) => clean(text.slice(0, start)) === before)] as const);
      for (const [name, one] of without) outcomes.push({ right: one, near: false, kind: `East Asian ${name}`, text: '', quiet: true });
      const other = without.filter(([, one]) => one !== right).map(([name]) => name);
      if (other.length) console.log(`${right ? 'right' : 'wrong'}, but not ${other.join(' nor ')}: ${path}\n         Word …${before.slice(-28)} | ${after.slice(0, 28)}…`);
    }
    const line = lines.findLast(({ start }) => clean(text.slice(0, start)).length <= before.length)!;
    const at = clean(text.slice(0, line.start)).length;
    // How much wider or narrower the text would have to be for a line to begin there. If much, the mark is likely older
    // than the text, or the paragraph is not indented as we think.
    const steps = right ? [] : Array.from({ length: 400 }, (_, i) => (i % 2 ? 1 : -1) * Math.ceil((i + 1) / 2) * 0.001);
    const step = steps.find((part) => breaksIn(width * (1 + part))), near = step !== undefined && Math.abs(step) <= 0.01;
    const all = lines.map((each) =>
      `\n           ${each.width.toFixed(1).padStart(6)} of ${(width - each.x).toFixed(1)}  ${text.slice(each.start, each.end)}`);
    const kind = `${script}${balanced ? ', balanced' : ''}, ${align === 'justify' ? `justified${compatibility?.shrinkSpaces ? ' in 2013' : ''}` : 'not justified'}`;
    const spaced = text.replace(/[\p{C}\u00ad]/gu, ''), at0 = [...spaced.matchAll(/\S/g)][before.length]?.index ?? 0;
    const divided = values.hyphens && /\p{L}$/u.test(spaced.slice(0, at0)) && /^\p{L}/u.test(spaced.slice(at0));
    const word = divided ? `, in ${/\p{L}+$/u.exec(spaced.slice(0, at0))![0]}-${/^\p{L}+/u.exec(spaced.slice(at0))![0]} (${languageAt(paragraph)})` : '';
    outcomes.push({ right, near, kind: divided ? 'divided word' : kind, text: [
      `${step === undefined ? 'in no width' : `if ${(100 * step).toFixed(1)}% wider`}: ` +
      `${[...families].join()} ${paragraph.mark.size} in ${width.toFixed(1)}${grid ? ' grid' : ''}, line ${lines.indexOf(line) + 1} of ${lines.length}${word}`,
      `Word …${before.slice(-28)} | ${after.slice(0, 28)}…`,
      `ours "${text.slice(line.start, line.end)}" ${at < before.length ? `begins ${before.length - at} letters before` : ''}`,
    ].join('\n         ') + (values.lines ? all.join('') : '') });
  }
  return outcomes;
}

const languageAt = ({ inlines }: LayoutParagraph): string => [...new Set(inlines.map(({ style }) => style.language ?? '?'))].join('/');
const textOf = ({ inlines }: LayoutParagraph): string =>
  inlines.map((inline) => ('text' in inline ? inline.text : '\ufffc')).join('');

// In the order of their hashes, so that what was seen when time is up is a fair sample.
const list = join(LAB, `tmp/textfonts/marked${values.hyphens ? '-hyphens' : ''}.json`), known = values.again && existsSync(list)
  ? new Set(JSON.parse(readFileSync(list, 'utf8')) as string[]) : undefined, compared: string[] = [];
const written = new Set((await Promise.all((values.written ?? []).map(writtenIn))).flat().map(({ path }) => path));
const documents = (await corpus()).filter(({ format, path, password }) => format === 'docx' && !password && path.includes(wanted)
  && (!known || known.has(path)) && (!values.written || written.has(path)))
  .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, Number(values.sample ?? Infinity));
const tally = new Map<string, { right: number; near: number; count: number }>(),
  until = Date.now() + 1000 * Number(values.seconds ?? Infinity);
let seen = 0, failed = 0, shown = 0;
for (const { path } of documents) {
  if (Date.now() > until) break;
  seen++;
  try {
    const outcomes = await check(join(LAB, 'corpus', path));
    if (outcomes.length) compared.push(path);
    for (const { right, near, kind, text, quiet } of outcomes) {
      const entry = tally.get(kind) ?? { right: 0, near: 0, count: 0 };
      tally.set(kind, entry);
      entry.count++;
      if (near) entry.near++;
      if (right) entry.right++;
      else if (!quiet && shown++ < Number(values.show ?? 25)) console.log(`${kind}: ${path}\n         ${text}`);
    }
  } catch { failed++; }
}
console.log(`${seen} files of ${documents.length}, ${failed} of them failed`);
for (const [kind, { right, near, count }] of [...tally].sort()) {
  console.log(`${kind.padEnd(44)}${right} of ${count} lines begin where Word's do (${((100 * right) / count).toFixed(1)}%), ${near} nearly`);
}
if (!known && !wanted && !values.written && seen === documents.length) writeFileSync(list, JSON.stringify(compared));
