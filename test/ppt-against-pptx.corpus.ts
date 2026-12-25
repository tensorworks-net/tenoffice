// Compares what we read from .ppt files with what we read from LibreOffice's conversions of them to .pptx, slide by slide:
// `./dev node test/ppt-against-pptx.corpus.ts <directory of conversions> [part of a path] [--show all | lines | property,property] [--most 20]`.
// The conversions are named by the first sixteen digits of the document's hash. Paragraphs with the same text are put side
// by side and what they come out as compared (size, font, color, bullet, indents), and the places of shapes with the
// same text. LibreOffice is wrong now and then as well: look at what differs, not at the numbers alone.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import type { Drawing, Frame, ListStyle } from '../src/core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../src/core/drawing/paint/paragraphs.ts';
import { DocumentError } from '../src/core/error.ts';
import type { LineSpacing } from '../src/core/text/properties.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import type { Presentation, Slide } from '../src/slides/model.ts';
import { read } from '../src/slides/ppt/read.ts';
import { pptx } from '../src/slides/pptx/index.ts';
import { backgroundOf, behind, frameOf, sheetOf, stylesOf, type Sheet } from '../src/slides/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { show, most = '12' }, positionals: [conversions = '', wanted = ''] } = parseArgs({ allowPositionals: true, options: { show: { type: 'string' }, most: { type: 'string' } } });

type Facts = Readonly<Record<string, string | number | undefined>>;
interface Line { readonly text: string; readonly facts: Facts }

const round = (value: number | string | undefined): number | string | undefined => (typeof value === 'number' ? Math.round(value * 10) / 10 : value);
const themed = (name: string | undefined, { theme }: Sheet): string => (name?.startsWith('+mj') ? theme.major.latin : name?.startsWith('+mn') ? theme.minor.latin : name ?? '');

const lineSpacing = (value: LineSpacing | undefined): string | number =>
  (!value ? '100%' : 'multiple' in value ? `${Math.round(value.multiple * 100)}%` : `${round('exactly' in value ? value.exactly : value.atLeast)}`);

function linesOf(text: RichText, styles: readonly (ListStyle | undefined)[], sheet: Sheet): Line[] {
  return text.blocks.filter(isParagraph).flatMap((block): Line[] => {
    const words = block.content.map(({ text: own, embed }) => own ?? (embed?.type === 'field' ? '#' : '')).join('').replace(/[\s\v]+/g, ' ').trim();
    if (!words || words === '#') return [];
    const level = block.props.level ?? 0, props = cascadeParagraph(styles, level, block.props), inherited = cascadeCharacter(styles, level), first = block.content.find(({ text: own }) => own?.trim());
    const look = { ...inherited, ...first?.props, font: { ...inherited.font, ...first?.props.font } }, hex = (color: Color | undefined): string => toHex(resolveColor(color ?? { theme: 'tx1' }, { theme: sheet.theme.colors, map: sheet.colorMap }));
    const { bullet } = props, spacing = (value: typeof props.spaceBefore): string | number | undefined => (typeof value === 'object' ? `${Math.round(value.lines * 100)}%` : round(value));
    return [{ text: words, facts: {
      level, size: look.size ?? 18, font: themed(look.font.latin, sheet), bold: String(look.bold ?? false), italic: String(look.italic ?? false), color: look.link ? 'link' : hex(look.color),
      underline: look.link ? 'link' : look.underline ?? 'none', baseline: Math.round((look.baseline ?? 0) * 100), align: props.align ?? 'left',
      bullet: bullet?.type ?? 'none', ...(bullet?.type === 'character' && { bulletText: bullet.text, bulletFont: themed(bullet.font, sheet), bulletSize: JSON.stringify(bullet.size) }),
      ...(bullet?.type === 'number' && { numbering: `${bullet.scheme} ${bullet.start ?? 1}` }), ...(bullet && bullet.type !== 'none' && { bulletColor: bullet.color === 'text' || !bullet.color ? 'text' : hex(bullet.color) }),
      start: round(props.indentStart ?? 0), first: round(props.indentFirst ?? 0), before: spacing(props.spaceBefore ?? 0), after: spacing(props.spaceAfter ?? 0),
      line: lineSpacing(props.lineSpacing),
      runs: block.content.filter(({ text: own }) => own).length, links: block.content.filter(({ props: { link } }) => link).map(({ props: { link } }) => link!.url ?? link!.action ?? 'slide').join(' '),
    } }];
  });
}

interface Shown { readonly lines: Line[]; readonly places: Map<string, Frame>; readonly kinds: Map<string, number>; readonly facts: Facts }

function outline(slide: Slide, presentation: Presentation): Shown {
  const sheet = sheetOf(presentation, slide), lines: Line[] = [], places = new Map<string, Frame>(), kinds = new Map<string, number>();
  const walk = (drawing: Drawing): void => {
    kinds.set(drawing.type, (kinds.get(drawing.type) ?? 0) + 1);
    if (drawing.type === 'group') drawing.children.forEach(walk);
    else if (drawing.type === 'shape' && drawing.text) {
      const own = linesOf(drawing.text, stylesOf(drawing, sheet, drawing.style?.font?.color ? { color: drawing.style.font.color } : {}), sheet), frame = frameOf(drawing, sheet);
      lines.push(...own);
      if (own.length && frame) places.set(own.map(({ text }) => text).join('|'), frame);
    } else if (drawing.type === 'table') for (const { cells } of drawing.table.rows) for (const { text } of cells) lines.push(...linesOf(text, stylesOf(drawing, sheet, {}), sheet));
  };
  slide.shapes.forEach(walk);
  const background = backgroundOf(sheet), fill = background && 'fill' in background ? background.fill : undefined;
  return { lines, places, kinds, facts: {
    background: fill?.type === 'solid' ? toHex(resolveColor(fill.color, { theme: sheet.theme.colors, map: sheet.colorMap })) : fill?.type, hidden: String(slide.hidden ?? false), transition: slide.transition?.type ?? 'none',
    after: slide.transition?.after, behind: behind(sheet).reduce((sum, { shapes }) => sum + shapes.length, 0), notes: notesText(slide), animated: String(countNodes(slide) > 0), comments: slide.comments?.length ?? 0,
  } };
}
const countNodes = ({ timing }: Slide): number => { let count = 0; const walk = (node: { readonly preset?: unknown; readonly children?: readonly unknown[] }): void => { if (node.preset) count++; for (const child of node.children ?? []) walk(child as typeof node); }; if (timing?.root) walk(timing.root); return count; };
const notesText = ({ notes }: Slide): string => (notes?.shapes ?? []).flatMap((shape) => (shape.type === 'shape' && shape.placeholder?.type === 'body' ? shape.text?.blocks ?? [] : [])).map((block) => (isParagraph(block) ? block.content.map(({ text = '' }) => text).join('') : '')).join(' ').replace(/\s+/g, ' ').trim();

const tally = new Map<string, { same: number; different: number; examples: string[]; pairs: Map<string, number> }>();
function compare(facts: string, a: Facts, b: Facts, where: string): void {
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const key = `${facts} ${name}`, entry = tally.get(key) ?? { same: 0, different: 0, examples: [], pairs: new Map<string, number>() }, [x, y] = [a[name], b[name]];
    tally.set(key, entry);
    if (x === y || (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) < 0.3)) entry.same++;
    else {
      entry.different++;
      entry.examples.push(`${where}: ours ${String(x).slice(0, 60)}, theirs ${String(y).slice(0, 60)}`);
      const pair = `${String(x).slice(0, 40)} | ${String(y).slice(0, 40)}`;
      entry.pairs.set(pair, (entry.pairs.get(pair) ?? 0) + 1);
    }
  }
}

const counts = { compared: 0, absent: 0, refused: 0, slides: 0, lines: 0, onlyOurs: 0, onlyTheirs: 0 }, texts: string[] = [];
for (const { path, sha256, password, copies = [] } of await corpus()) {
  if (!/\.(ppt|pps|pot)$/i.test(path) || ![path, ...copies].some((name) => name.includes(wanted))) continue;
  const converted = join(conversions, `${sha256.slice(0, 16)}.pptx`);
  if (!existsSync(converted)) { counts.absent++; continue; }
  try {
    const ours = read(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password }), theirs = await pptx.read!(readFileSync(converted), {});
    counts.compared++;
    compare('file', { slides: ours.slides.length, width: round(ours.width), height: round(ours.height), title: ours.properties.title, author: ours.properties.author }, { slides: theirs.slides.length, width: round(theirs.width), height: round(theirs.height), title: theirs.properties.title, author: theirs.properties.author }, path);
    for (const [i, slide] of ours.slides.entries()) {
      const other = theirs.slides[i];
      if (!other) break;
      counts.slides++;
      const [a, b] = [outline(slide, ours), outline(other, theirs)], where = `${path}#${i + 1}`, left = [...b.lines];
      compare('slide', a.facts, b.facts, where);
      compare('kinds', Object.fromEntries(a.kinds), Object.fromEntries(b.kinds), where);
      for (const line of a.lines) {
        const at = left.findIndex(({ text }) => text === line.text);
        if (at < 0) { counts.onlyOurs++; texts.push(`${where}: ours alone: ${line.text.slice(0, 80)}`); continue; }
        counts.lines++;
        compare('text', line.facts, left.splice(at, 1)[0]!.facts, `${where} "${line.text.slice(0, 24)}"`);
      }
      for (const { text } of left) { counts.onlyTheirs++; texts.push(`${where}: theirs alone: ${text.slice(0, 80)}`); }
      for (const [text, frame] of a.places) {
        const there = b.places.get(text), corner = ({ x, y, width, height, rotation = 0 }: Frame): Facts => ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), rotation: Math.round(rotation) });
        if (there) compare('place', corner(frame), corner(there), `${where} "${text.slice(0, 24)}"`);
      }
    }
  } catch (error) {
    if (!(error instanceof DocumentError)) console.log(path, error instanceof Error ? error.stack?.split('\n').slice(0, 3).join(' ') : error);
    counts.refused++;
  }
}
console.log(counts);
for (const [name, { same, different }] of tally) console.log(`${name.padEnd(20)} same ${String(same).padStart(6)}  different ${String(different).padStart(6)}`);
if (show) {
  if (show.includes('lines')) console.log(texts.slice(0, Number(most)).join('\n'));
  for (const [name, { examples, pairs, different }] of tally) {
    if (!different || (show !== 'all' && !show.split(',').includes(name))) continue;
    const step = Math.max(1, Math.floor(examples.length / Number(most)));
    console.log(`==== ${name}\n${[...pairs].sort((a, b) => b[1] - a[1]).slice(0, Number(most)).map(([pair, count]) => `${count}  ${pair}`).join('\n')}`);
    console.log(examples.filter((_, i) => i % step === 0).slice(0, Number(most)).join('\n'));
  }
}
