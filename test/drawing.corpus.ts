// Reads every drawing, theme and table style in the corpus, writes it and reads it again: `./dev node test/drawing.corpus.ts
// [part of a file's name] [--every <n>] [--problems <how many to show>]`. Says how many came back the same, and shows the first
// difference of those that did not.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import * as charts from '../src/core/chart/chartml/part.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { MediaReader, MediaWriter, type ReadContext, type WriteContext } from '../src/core/drawing/ooxml/context.ts';
import { readDrawings, readGraphic, writeDrawings, writeGraphic } from '../src/core/drawing/ooxml/drawing.ts';
import { ShapeIds, ShapeNumbers } from '../src/core/drawing/ooxml/ids.ts';
import { readTableStyles, writeTableStyles } from '../src/core/drawing/ooxml/table.ts';
import { readSchemes, readTheme, writeTheme, writeThemeOverride } from '../src/core/drawing/ooxml/theme.ts';
import { length } from '../src/core/drawing/ooxml/values.ts';
import { equal } from '../src/core/equal.ts';
import { Package } from '../src/core/package/opc.ts';
import { attribute, child, elements, parseXml, serialize, textContent, writeXml, xml, type XmlElement, type XmlNode } from '../src/core/package/xml.ts';
import { richText } from '../src/core/text/text.ts';

const root = join(homedir(), 'tenoffice/corpus');
const { values: { every, problems: shown }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, problems: { type: 'string', default: '50' } } });
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.(doc|dot|xls|xlt|ppt|pot|pps)[xm]$/i.test(name) && name.includes(wanted)).sort().filter((_, index) => index % Number(every) === 0);

// Attributes that are what they are without being written.
const NOTHING: Readonly<Record<string, string>> = { lvl: '0', flipH: '0', flipV: '0', rot: '0', fromWordArt: '0', l: '0', t: '0', r: '0', b: '0' };

const counts: Record<string, number> = { parts: 0, same: 0, different: 0, failed: 0, slow: 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

interface Kind {
  readonly name: RegExp;
  readonly root?: string;
  read(root: XmlElement, context: ReadContext): unknown;
  write(value: never, context: WriteContext): XmlElement;
}

const drawingsOf = (drawings: readonly Drawing[]): Drawing[] => drawings.flatMap((drawing) => [drawing, ...(drawing.type === 'group' ? drawingsOf(drawing.children) : [])]);
const withNumbers = (drawings: readonly Drawing[], context: WriteContext): WriteContext => ({ ...context, ids: new ShapeNumbers(drawingsOf(drawings).map(({ id }) => id)) });

const KINDS: Kind[] = [
  {
    name: /^\/ppt\/(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)\/[^/]*\.xml$/i,
    read: (part, context) => readDrawings(child(part, 'p:cSld', 'p:spTree'), { ...context, ids: new ShapeIds(part) }),
    write: (value: Drawing[], context) => xml('p:sld', null, xml('p:cSld', null, xml('p:spTree', null, writeDrawings(value, 'p', withNumbers(value, context))))),
  },
  {
    name: /\/drawings\/[^/]*\.xml$/i,
    root: 'c:userShapes',
    read: (part, context) => { const ids = new ShapeIds(part); return [...elements(part)].flatMap((anchor) => readDrawings(anchor, { ...context, ids })); },
    write: (value: Drawing[], context) => xml('c:userShapes', null, xml('cdr:relSizeAnchor', null, writeDrawings(value, 'cdr', withNumbers(value, context)))),
  },
  {
    name: /^\/xl\/drawings\/[^/]*\.xml$/i,
    read: (part, context) => {
      const ids = new ShapeIds(part);
      const anchors = [...elements(part)].flatMap((anchor) => (anchor.name === 'mc:AlternateContent' ? [...elements(child(anchor, 'mc:Choice'))] : [anchor]));
      return anchors.flatMap((anchor) => readDrawings(anchor, { ...context, ids }));
    },
    write: (value: Drawing[], context) => xml('xdr:wsDr', null, xml('xdr:twoCellAnchor', null, writeDrawings(value, 'xdr', withNumbers(value, context)))),
  },
  {
    name: /^\/word\/(document|header\d*|footer\d*)\.xml$/i,
    read: (part, context) => {
      const ids = new ShapeIds(part);
      return [...graphics(part)].flatMap((holder) => {
        const extent = child(holder, 'wp:extent'), size = (name: string): number => length(attribute(extent, name)) ?? 0;
        const properties = child(holder, 'wp:docPr'), frameProperties = child(holder, 'wp:cNvGraphicFramePr');
        return readGraphic(child(holder, 'a:graphic')!, { ...context, ids, textBox: (content) => richText(textContent(content).replace(/\n/g, ' ')) }, {
          ...(properties && { properties }), ...(frameProperties && { frameProperties }), width: size('cx'), height: size('cy'),
        }) ?? [];
      });
    },
    write: (value: Drawing[], context) => {
      const own = { ...withNumbers(value, context), textBox: (text: ReturnType<typeof richText>) => xml('w:txbxContent', null, xml('w:t', null, text.blocks.map((block) => ('content' in block ? block.content.map((inline) => inline.text ?? '').join('') : '')))) };
      return xml('w:body', null, value.map((drawing) => {
        const { properties, frameProperties, graphic } = writeGraphic(drawing, own);
        return xml('wp:inline', null, xml('wp:extent', { cx: Math.round((drawing.frame?.width ?? 0) * 12700), cy: Math.round((drawing.frame?.height ?? 0) * 12700) }), properties, frameProperties, graphic);
      }));
    },
  },
  { name: /\/theme\/theme\d*\.xml$/i, read: readTheme, write: writeTheme },
  { name: /\/theme\/themeOverride\d*\.xml$/i, read: readSchemes, write: writeThemeOverride },
  {
    name: /^\/ppt\/tableStyles\.xml$/i,
    read: readTableStyles,
    write: (value: ReturnType<typeof readTableStyles>, context) => writeTableStyles(value.styles, value.default, context),
  },
];

function* graphics(element: XmlElement): Generator<XmlElement> {
  for (const inner of elements(element)) {
    if (inner.name === 'wp:inline' || inner.name === 'wp:anchor') { if (child(inner, 'a:graphic')) yield inner; }
    else if (inner.name !== 'mc:Fallback') yield* graphics(inner);
  }
}

const seen = new Set<string>();
for (const file of files) {
  let source: Package;
  try {
    source = Package.read(readFileSync(join(root, file)));
  } catch {
    continue; // not a zip: the package's own tests see to those
  }
  for (const part of source.names) {
    if (!KINDS.some(({ name }) => name.test(part))) continue;
    const where = `${file} ${part}`;
    let read: XmlElement;
    try {
      const data = source.data(part)!, key = createHash('sha1').update(data).update(JSON.stringify(source.relationships(part))).digest('base64');
      if (seen.has(key)) continue;
      seen.add(key);
      read = parseXml(data);
    } catch {
      continue;
    }
    const kind = KINDS.find(({ name, root: only }) => name.test(part) && (!only || only === read.name));
    if (!kind) continue;
    counts['parts']!++;
    try {
      const start = performance.now();
      const media = new MediaReader(source);
      const value = kind.read(read, { package: source, source: part, media, charts, anchor: (name) => name });
      if (Array.isArray(value)) counts['drawings'] = (counts['drawings'] ?? 0) + value.length;
      const target = new Package();
      target.set(part, 'application/xml', ''); // takes the name: a chart in it may have drawings too
      const written = kind.write(value as never, { package: target, source: part, media: new MediaWriter(target, media.media, `/${part.split('/')[1]}`), charts,
        part: (name) => (name.startsWith('/') ? name : undefined) });
      target.set(part, 'application/xml', writeXml(written));
      const again = Package.read(target.write());
      const back = kind.read(again.xml(part)!, { package: again, source: part, media: new MediaReader(again), charts, anchor: (name) => name });
      if (performance.now() - start > 1000) { counts['slow']!++; note('slow', where); }
      const missing = lost(read, written);
      if (missing) note(`lost ${missing}`, where);
      if (equal(value, back)) counts['same']!++;
      else { counts['different']!++; note(`differs at ${difference(value, back)}`, where); }
    } catch (error) {
      counts['failed']!++;
      note(String((error as Error).stack?.split('\n').slice(0, 3).join(' ')), where);
    }
  }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, Number(shown))) console.log(`${count} × ${problem}\n    ${example}`);

// Without what says nothing, and then what is empty.
function plain(element: XmlElement): XmlElement {
  const attributes = Object.fromEntries(Object.entries(element.attributes).filter(([name, value]) => (NOTHING[name] !== value || element.name === 'a:rPr') && !/^(mc:Ignorable|a14:legacy\w+)$/.test(name)));
  const children = element.children.flatMap((node): XmlNode[] => {
    if (typeof node !== 'object' || !('name' in node)) return [node];
    const inner = plain(node);
    return inner.children.length || Object.keys(inner.attributes).length ? [inner] : [];
  });
  return { ...element, attributes, children };
}

// The first name of an attribute or element that occurs in the file less often afterwards. Runs that look the same become
// one, so what is in their properties counts once.
function lost(before: XmlElement, after: XmlElement): string | undefined {
  const count = (element: XmlElement, into: Map<string, number>, inRun = false): Map<string, number> => {
    const add = (name: string): unknown => into.set(name, inRun ? 1 : (into.get(name) ?? 0) + 1);
    inRun ||= element.name === 'a:rPr';
    const { name: own, attributes, children } = element;
    if (!own.startsWith('mc:') && (children.length || Object.keys(attributes).length)) {
      add(own);
      for (const name in attributes) if (/^a/.test(own)) add(`${own}@${name}`);
    }
    for (const inner of elements(element)) if (inner.name !== 'mc:Fallback') count(inner, into, inRun);
    return into;
  };
  const tree = child(before, 'p:cSld', 'p:spTree');
  const left = count(plain(tree ? { ...tree, children: tree.children.slice(tree.children.findIndex((node) => typeof node === 'object' && 'name' in node && node.name === 'p:grpSpPr') + 1) } : before), new Map()), right = count(plain(parseXml(serialize(after))), new Map());
  const ignored = /^(w|wp|wp14|w14|w10|v|o|xdr|xml|m):|^cdr:(from|to|ext|relSizeAnchor|absSizeAnchor)$|^p:(nvGrpSpPr|notes|notesMaster|handoutMaster|cSld|sld|ph|bg|clr|timing|transition|hf|txStyles|title|body|other|embed|oleObj|control)|^c:|@(dirty|err|smtClean|smtId|panose|pitchFamily|charset|extrusionOk|bmk|lastClr|noProof|lang)$|a:(r|t|avLst|gdLst|ahLst|cxnLst|lstStyle|rPr|fillRect|srcRect|gd|bodyPr|tailEnd|headEnd|endParaRPr)$|a:(scrgbClr|hslClr)/;
  for (const [name, number] of left) if (!ignored.test(name) && (right.get(name) ?? 0) < number) return name;
  return undefined;
}

function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a === 'string' && typeof b === 'string') {
    let at = 0;
    while (a[at] === b[at]) at++;
    return `${path.replace(/\/\d+/g, '/*')}: …${a.slice(Math.max(0, at - 60), at + 60)} → …${b.slice(Math.max(0, at - 60), at + 60)}`;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path.replace(/\/\d+/g, '/*')}: ${JSON.stringify(a)?.slice(0, 120)} → ${JSON.stringify(b)?.slice(0, 120)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a as Record<string, unknown>)[key], right = (b as Record<string, unknown>)[key];
    if (!equal(left, right)) return difference(left, right, `${path}/${key}`);
  }
  return path;
}
