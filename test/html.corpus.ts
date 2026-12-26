// HTML and Markdown over the corpus of Word documents:  ./dev node test/html.corpus.ts [part of a path] [options]
//
//   (nothing)      each is written as HTML and that is read again: how much of its text looks as it did, and what does not
//   --mail         as a mail, where each element says itself how it looks
//   --markdown     the same with Markdown, where only what things are counts
//   --theirs       LibreOffice writes the HTML: how much of the text there is when we read it
//   --show         prints what is written
//   --sample 100   that many files, always the same ones
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import type { Hyperlink } from '../src/core/text/properties.ts';
import { linkOf } from '../src/word/fields/instruction.ts';
import { symbolText } from '../src/core/fonts/symbols.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import { read as readHtml } from '../src/word/html/read.ts';
import { write as writeHtml } from '../src/word/html/write.ts';
import { read as readWord } from '../src/word/index.ts';
import { read as readMarkdown } from '../src/word/markdown/read.ts';
import { write as writeMarkdown } from '../src/word/markdown/write.ts';
import type { FieldStart, Note, Table, WordDocument } from '../src/word/model.ts';
import { labelsOf, resolveParagraph, resolveRun, styleSheet, type Place, type TextLabels } from '../src/word/resolve/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { markdown: { type: 'boolean' }, mail: { type: 'boolean' }, theirs: { type: 'boolean' }, show: { type: 'boolean' }, sample: { type: 'string', default: '100' } },
});

const all = (await corpus()).filter(({ path, format }) => (format === 'docx' || format === 'rtf') && path.includes(wanted)).map(({ path }) => path), roll = dice(2);
for (let i = all.length - 1; i > 0; i--) { const j = roll(i + 1); [all[i], all[j]] = [all[j]!, all[i]!]; }
const files = all.slice(0, values.sample === 'all' ? undefined : Number(values.sample));

// ---- what a reader of the document sees ----

interface Seen {
  readonly text: string;
  readonly looks: Readonly<Record<string, unknown>>; // of the paragraph
  readonly letters: readonly { readonly text: string; readonly looks: Readonly<Record<string, unknown>> }[];
}

const PARAGRAPH = values.markdown ? ['heading', 'label'] : ['heading', 'label', 'align', 'indentStart', 'indentFirst', 'spacing', 'shading', 'borders'], CHARACTER = values.markdown ? ['bold', 'italic', 'strike', 'link'] : ['bold', 'italic', 'strike', 'link', 'font', 'size', 'color', 'underline', 'highlight', 'caps', 'script'];
const round = (value: number | undefined): number => Math.round((value ?? 0) * 2) / 2;
// Black is what text is without a color.
const hexOf = (document: WordDocument, color: Color): string | undefined => { const hex = toHex(resolveColor(color, styleSheet(document).colors)); return hex === '000000' ? undefined : hex; };

// In Markdown a cell is one line.
function* inCell(all: Iterable<Seen>): Generator<Seen> {
  if (!values.markdown) { yield* all; return; }
  const inside = [...all];
  if (inside.length) yield { text: inside.map(({ text }) => text).join(''), letters: inside.flatMap(({ letters }) => letters), looks: {} };
}

function* seenIn(document: WordDocument, text: RichText, labels: TextLabels | undefined = labelsOf(document, text), place: Place = {}): Generator<Seen> {
  for (const [i, block] of text.blocks.entries()) {
    if (block.type === 'table') {
      for (const [r, { cells }] of (block as unknown as Table).rows.entries()) for (const [c, { content, props: { merge } }] of cells.entries()) if (merge !== 'continue') yield* inCell(seenIn(document, content, labels?.tables.get(i)?.[r]?.[c]));
      continue;
    }
    if (!isParagraph(block)) continue;
    const paragraph = resolveParagraph(document, block.props, place), { props, style } = paragraph, name = document.styles[style ?? '']?.name ?? '', label = labels?.paragraphs.get(i), letters: { text: string; looks: Record<string, unknown> }[] = [], notes: Note[] = [], links: (Hyperlink | undefined)[] = [];
    for (const { text: own, embed, props: said } of block.content) {
      if (embed?.type === 'footnote' || embed?.type === 'endnote') notes.push(embed as Note);
      if (embed?.type === 'fieldStart') links.push(linkOf((embed as FieldStart).instruction));
      else if (embed?.type === 'fieldEnd') links.pop();
      const { props: run, style: look } = resolveRun(document, said, paragraph);
      if (own === undefined || run.hidden) continue;
      const shown = (run.font?.symbol ? symbolText(run.font.symbol, own) : own).replace(/[\s\u00ad\u200b]+/g, ''), { color, highlight, shading } = run;
      if (!shown) continue;
      letters.push({ text: shown, looks: {
        bold: look.bold ?? false, italic: look.italic ?? false, strike: look.strike !== undefined, link: said.link?.url ?? links.findLast((link) => link !== undefined)?.url, font: run.font?.symbol ? undefined : look.font.latin, size: round(look.size), underline: look.underline !== undefined,
        color: !color || 'auto' in color ? undefined : hexOf(document, color), highlight: highlight ? true : shading !== undefined || undefined, caps: look.caps ?? 'none', script: run.script === 'normal' ? undefined : run.script,
      } });
    }
    const written = letters.map(({ text }) => text).join(''), line = (side: typeof props.borderTop): boolean => side !== undefined && side.style !== 'none';
    if (written) {
      yield { text: written, letters, looks: {
        heading: /^heading ([1-6])$/i.exec(name)?.[1] ?? ((props.outlineLevel ?? 9) < 6 && !/^(?:title|toc)/i.test(name) ? String(props.outlineLevel! + 1) : undefined), label: label && (label.level.format === 'bullet' ? '•' : label.text.replace(/\s/g, '')) || undefined, align: props.align ?? 'start', indentStart: round(props.indentStart), indentFirst: label ? 0 : round(props.indentFirst),
        spacing: JSON.stringify(props.lineSpacing ?? { multiple: 1 }, (_, value: unknown) => (typeof value === 'number' ? Math.round(value * 100) / 100 : value)), shading: props.shading !== undefined, borders: [props.borderTop, props.borderBottom, props.borderStart, props.borderEnd].map(line).join(),
      } };
    }
    for (const { content } of notes) yield* seenIn(document, content);
  }
}

// ---- how much of it is the same ----

const found = new Map<string, string[]>();
const note = (what: string, example: string): void => { const list = found.get(what); if (!list) found.set(what, [example]); else if (list.at(-1) !== example) list.push(example); };
const different = new Map<string, number>(), examples = new Map<string, string[]>();
const count = (what: string, letters: number, example: string): void => { different.set(what, (different.get(what) ?? 0) + letters); const list = examples.get(what) ?? []; if (list.length < 400) list.push(example); examples.set(what, list); };

// Paragraphs that have the same text, in their order, looking no further than some ahead.
function* pairs(one: readonly Seen[], other: readonly Seen[]): Generator<readonly [Seen | undefined, Seen | undefined]> {
  let i = 0, j = 0;
  while (i < one.length && j < other.length) {
    if (one[i]!.text === other[j]!.text) { yield [one[i++], other[j++]]; continue; }
    let step = 1;
    const isAt = (a: number, b: number): boolean => one[i + a] !== undefined && one[i + a]!.text === other[j + b]?.text;
    for (; step < 400; step++) if (isAt(step, 0) || isAt(0, step) || isAt(step, step)) break;
    const [a, b] = isAt(step, 0) ? [step, 0] : isAt(0, step) ? [0, step] : [Math.min(step, one.length - i), Math.min(step, other.length - j)];
    for (let k = 0; k < a; k++) yield [one[i++], undefined];
    for (let k = 0; k < b; k++) yield [undefined, other[j++]];
  }
  while (i < one.length) yield [one[i++], undefined];
  while (j < other.length) yield [undefined, other[j++]];
}

function compare(path: string, before: readonly Seen[], after: readonly Seen[]): { readonly letters: number; readonly lost: number } {
  let letters = 0, lost = 0;
  for (const [one, other] of pairs(before, after)) {
    if (!one || !other) { const text = (one ?? other)!.text; lost += text.length; count(one ? 'text is missing' : 'text is new', text.length, `${path}: ${text.slice(0, 90)}`); continue; }
    letters += one.text.length;
    if (values.theirs) continue;
    for (const name of PARAGRAPH) if (one.looks[name] !== other.looks[name]) count(name, one.text.length, `${path}: ${String(one.looks[name])} → ${String(other.looks[name])}  ${one.text.slice(0, 40)}`);
    const looks = other.letters.flatMap(({ text, looks }) => Array.from({ length: text.length }, () => looks));
    let at = 0;
    for (const { text, looks: own } of one.letters) {
      const theirs = looks[at]!;
      for (const name of CHARACTER) if (own[name] !== theirs[name]) count(name, text.length, `${path}: ${String(own[name])} → ${String(theirs[name])}  ${text.slice(0, 40)}`);
      at += text.length;
    }
  }
  return { letters, lost };
}

function throughLibreOffice(path: string): Uint8Array {
  const base = join(LAB, 'tmp/text');
  mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, 'html-'));
  try {
    const file = join(directory, `in.${path.split('.').at(-1)}`);
    writeFileSync(file, readFileSync(join(LAB, 'corpus', path)));
    execFileSync('soffice', [`-env:UserInstallation=file://${directory}/profile`, '--headless', '--norestore', '--convert-to', 'html:HTML (StarWriter):EmbedImages', '--outdir', directory, file], { env: { ...process.env, TMPDIR: directory, HOME: directory, SAL_USE_VCLPLUGIN: 'svp' }, timeout: 200_000, stdio: 'pipe' });
    return readFileSync(join(directory, 'in.html'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const times: { readonly read: number; readonly write: number; readonly size: number; readonly path: string }[] = [];
let letters = 0, lost = 0, failed = 0;
for (const path of files) {
  let document: WordDocument;
  try { document = await readWord(new Uint8Array(readFileSync(join(LAB, 'corpus', path)))); } catch { continue; } // for the other scripts
  try {
    const start = performance.now(), data = values.theirs ? throughLibreOffice(path) : values.markdown ? await writeMarkdown(document) : await writeHtml(document, { for: values.mail ? 'mail' : 'page' }), middle = performance.now();
    if (values.show) console.log(new TextDecoder().decode(data).replace(/data:[^"')]{100,}/g, (url) => `${url.slice(0, 40)}…`));
    const again = values.markdown ? readMarkdown(data) : readHtml(data);
    times.push({ write: middle - start, read: performance.now() - middle, size: new TextDecoder().decode(data).replace(/data:[^"')]+/g, '').length, path });
    const result = compare(path, [...seenIn(document, document.body)], [...seenIn(again, again.body)]);
    letters += result.letters;
    lost += result.lost;
  } catch (error) {
    failed++;
    note(error instanceof Error ? error.stack?.split('\n').slice(0, 5).join(' ') ?? error.message : String(error), path);
  }
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, each) => total + each, 0), percent = (part: number): string => `${((100 * part) / Math.max(1, letters)).toFixed(2)}%`;
console.log(`${times.length} documents, ${failed} failed; ${letters} letters, ${percent(lost)} missing or new; written in ${(sum(times.map(({ write }) => write)) / 1000).toFixed(1)} s, read in ${(sum(times.map(({ read }) => read)) / 1000).toFixed(1)} s`);
for (const [what, paths] of found) console.log(`\n${paths.length} × ${what}\n  ${paths.slice(0, 3).join('\n  ')}`);
for (const [what, amount] of [...different].sort((a, b) => b[1] - a[1])) {
  const list = examples.get(what)!, perFile = new Map(list.map((each) => [each.split(': ')[0]!, each]));
  console.log(`\n${percent(amount).padStart(8)} ${what}\n  ${[...perFile.values()].slice(0, 7).map((each) => each.slice(0, 230)).join('\n  ')}`);
}
console.log('\nslowest');
for (const { read, write, size, path } of times.sort((a, b) => b.read + b.write - a.read - a.write).slice(0, 5)) console.log(`${write.toFixed(0).padStart(7)} + ${read.toFixed(0)} ms  ${(size / 2 ** 20).toFixed(1)} MB  ${path}`);
