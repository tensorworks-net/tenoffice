// Reads all VML in the corpus: `./dev node test/vml.corpus.ts [part of a file's name] [--every <n>]`. Where Word wrote a drawing twice,
// as DrawingML and for older versions as VML, both should come out alike; what differs is counted, with an example.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveColor, toHex, type Color, type ColorContext } from '../src/core/color.ts';
import { loadPresets, toCustom } from '../src/core/drawing/geometry/presets.ts';
import type { Drawing, Fill, Frame, LineEnd, Shape } from '../src/core/drawing/model.ts';
import { MediaReader } from '../src/core/drawing/ooxml/context.ts';
import { readGraphic } from '../src/core/drawing/ooxml/drawing.ts';
import { readTheme } from '../src/core/drawing/ooxml/theme.ts';
import { length } from '../src/core/drawing/ooxml/values.ts';
import type { DrawingEnvironment } from '../src/core/drawing/paint/environment.ts';
import { resolveLook } from '../src/core/drawing/paint/look.ts';
import type { Theme } from '../src/core/drawing/theme.ts';
import { VmlReader } from '../src/core/ole/vml/index.ts';
import { Package } from '../src/core/package/opc.ts';
import { attribute, child, decodeXml, isElement, type XmlElement } from '../src/core/package/xml.ts';
import { richText } from '../src/core/text/text.ts';
import { parseVml } from '../src/sheets/xlsx/comments.ts';

const { values: { every }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' } } }), root = join(homedir(), 'tenoffice/corpus');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(doc|dot|xls|xlt|ppt|pot|pps)[xm]$/i.test(name) && name.includes(wanted)).sort().filter((_, index) => index % Number(every) === 0);
const counts = { files: 0, drawings: 0, failed: 0, pairs: 0 }, kinds = new Map<string, number>(), differences = new Map<string, { count: number; examples: string[] }>();
const note = (what: string, example: string): void => {
  const known = differences.get(what) ?? { count: 0, examples: [] };
  known.count++;
  if (known.examples.length < 4) known.examples.push(example);
  differences.set(what, known);
};

function* holders(element: XmlElement): Generator<XmlElement> {
  for (const node of element.children) {
    if (!isElement(node)) continue;
    if (node.name === 'mc:AlternateContent' || node.name === 'w:pict' || node.name === 'w:object') yield node;
    if (node.name !== 'mc:AlternateContent') yield* holders(node);
  }
}

const presets = await loadPresets(), usual = (preset: string): object => toCustom({ preset }, presets)?.adjust ?? {};
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

// The properties that can be compared, in words.
function describe(drawing: Drawing, colors: ColorContext, theme: Theme | undefined, within: Frame | undefined): Record<string, unknown> {
  const color = (value: Color | undefined, context: ColorContext = colors): unknown => {
    if (!value) return undefined;
    const rgba = resolveColor(value, context);
    return rgba[3] < 0.004 ? 'none' : [toHex(rgba), Math.round(rgba[3] * 100)];
  };
  const fill = (value: Fill | undefined, context = colors): unknown => (!value || value.type === 'none' ? 'none' : value.type === 'solid' ? color(value.color, context)
    : value.type === 'gradient' ? [value.path ?? value.angle, value.focus, value.stops.map((stop) => [Math.round(stop.at * 100), color(stop.color, context)])]
      : value.type === 'pattern' ? [value.preset, color(value.foreground), color(value.background)] : value.type);
  const { frame } = drawing, look = drawing as Shape, { geometry, body } = look, resolved = resolveLook(look, { colors, ...(theme && { theme }) } as DrawingEnvironment);
  const line = resolved.line?.value, lineColors = resolved.line?.environment.colors ?? colors, shadow = resolved.effects?.value.outerShadow;
  const lined = line?.fill && line.fill.type !== 'none', end = (value: LineEnd | undefined): unknown => (!value || value.type === 'none' ? 'none' : [value.type, value.width ?? 'medium', value.length ?? 'medium']);
  return {
    type: drawing.type, width: within && frame ? (100 * frame.width) / within.width : frame?.width, height: within && frame ? (100 * frame.height) / within.height : frame?.height, turn: [frame?.rotation ?? 0, frame?.flipH ?? false, frame?.flipV ?? false],
    geometry: geometry && ('preset' in geometry ? geometry.preset : 'custom'), adjust: geometry && 'preset' in geometry && geometry.preset !== 'custom' ? { ...usual(geometry.preset), ...geometry.adjust } : undefined,
    ...(drawing.type === 'shape' && {
      fill: fill(resolved.fill?.value, resolved.fill?.environment.colors), line: fill(line?.fill, lineColors), ...(lined && { lineWidth: line.width ?? 0.75, dash: line.dash ?? 'solid', compound: line.compound ?? 'single', head: end(line.head), tail: end(line.tail) }),
      shadow: shadow && [Math.round(shadow.distance), Math.round(shadow.direction), color(shadow.color, resolved.effects?.environment.colors)],
      ...(look.text && { anchor: body?.anchor ?? 'top', direction: body?.direction ?? 'horizontal', insets: [body?.insetLeft ?? 7.2, body?.insetTop ?? 3.6, body?.insetRight ?? 7.2, body?.insetBottom ?? 3.6], textTurn: body?.rotation ?? 0, wrap: body?.wrap ?? true, fit: body?.fit?.type ?? 'none', warp: body?.warp?.preset === 'textNoShape' ? undefined : body?.warp?.preset }),
    }),
  };
}

function alike(a: unknown, b: unknown, by: number): boolean {
  if (typeof a === 'number' && typeof b === 'number') return near(a, b, by);
  if (typeof a === 'string' && typeof b === 'string' && /^[\dA-F]{6}$/.test(a) && /^[\dA-F]{6}$/.test(b)) return [0, 2, 4].every((i) => near(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), 3));
  if (typeof a === 'object' && typeof b === 'object' && a && b) return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => alike((a as never)[key], (b as never)[key], by));
  return a === b;
}

function compare(ours: Drawing, theirs: Drawing, colors: ColorContext, theme: Theme | undefined, where: string, groups?: readonly [Frame, Frame]): void {
  counts.pairs++;
  const a = describe(ours, colors, theme, groups?.[0]), b = describe(theirs, colors, theme, groups?.[1]);
  for (const key in b) {
    if (!alike(a[key], b[key], key === 'adjust' ? 60 : key === 'line' || key === 'fill' || key === 'shadow' ? 2 : 0.6)) note(key, `${where} ${b['geometry'] ?? b['type']}: vml ${JSON.stringify(a[key])} drawingml ${JSON.stringify(b[key])}`);
  }
  if (ours.type === 'group' && theirs.type === 'group' && ours.children.length === theirs.children.length) ours.children.forEach((each, i) => compare(each, theirs.children[i]!, colors, theme, where, [ours.inner, theirs.inner]));
}

for (const file of files) {
  let source: Package;
  try { source = Package.read(readFileSync(join(root, file))); } catch { continue; }
  counts.files++;
  for (const part of source.names) {
    if (!/\/word\/(document|header\d*|footer\d*)\.xml$|\.vml$/i.test(part)) continue;
    const where = `${file} ${part}`;
    try {
      const tree = part.endsWith('.vml') ? parseVml(decodeXml(source.data(part)!)) : source.xml(part);
      if (!tree) continue;
      const context = { package: source, source: part, media: new MediaReader(source), textBox: () => richText('x') }, reader = new VmlReader(context);
      if (part.endsWith('.vml')) { for (const { drawing } of reader.read(tree)) count(drawing); continue; }
      const themePart = source.names.find((name) => /\/word\/theme\/theme1\.xml$/i.test(name)), themeTree = themePart && source.xml(themePart);
      const theme = themeTree ? readTheme(themeTree, { ...context, source: themePart! }) : undefined, colors: ColorContext = theme ? { theme: theme.colors } : {};
      for (const holder of holders(tree)) {
        if (holder.name !== 'mc:AlternateContent') { for (const { drawing } of reader.read(holder)) count(drawing); continue; }
        const fallback = child(holder, 'mc:Fallback', 'w:pict'), graphic = child(holder, 'mc:Choice', 'w:drawing'), box = child(graphic, 'wp:anchor') ?? child(graphic, 'wp:inline');
        const [old] = fallback ? reader.read(fallback) : [];
        if (old) count(old.drawing);
        if (!old || !box) continue;
        const extent = child(box, 'wp:extent'), size = (name: string): number => length(attribute(extent, name)) ?? 0;
        const drawing = readGraphic(child(box, 'a:graphic')!, context, { properties: child(box, 'wp:docPr')!, width: size('cx'), height: size('cy') });
        if (drawing) compare(old.drawing, drawing, colors, theme, where);
      }
    } catch (error) {
      counts.failed++;
      note(`failed: ${String(error).slice(0, 80)}`, where);
    }
  }
}

function count(drawing: Drawing): void {
  counts.drawings++;
  const geometry = 'geometry' in drawing ? drawing.geometry : undefined, kind = drawing.type === 'shape' && geometry ? ('preset' in geometry ? geometry.preset : 'custom') : drawing.type;
  kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  if (JSON.stringify(drawing).includes('null')) note('null in the result', JSON.stringify(drawing).slice(0, 200)); // NaN and Infinity
  if (drawing.type === 'group') drawing.children.forEach(count);
}

console.log(counts, [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, times]) => `${kind} ${times}`).join(', '));
for (const [what, { count: times, examples }] of [...differences].sort((a, b) => b[1].count - a[1].count)) {
  console.log(`${times} × ${what}`);
  for (const example of examples) console.log(`    ${example.slice(0, 420)}`);
}
