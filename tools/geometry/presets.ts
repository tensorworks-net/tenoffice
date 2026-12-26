// Makes src/core/drawing/geometry/{preset-shapes,preset-adjustments,preset-warps}.ts from the definitions that come with ECMA-376 part 1
// (OfficeOpenXML-DrawingMLGeometries.zip), in the short form that geometry/presets.ts reads.
//
//   ./dev node tools/geometry/presets.ts <directory of the two XML files>
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { attribute, child, elements, parseXml, type XmlElement } from '../../src/core/package/xml.ts';

const [directory = '.'] = process.argv.slice(2);
const LETTERS: Readonly<Record<string, string>> = { moveTo: 'M', lnTo: 'L', arcTo: 'A', quadBezTo: 'Q', cubicBezTo: 'C', close: 'Z' };

const local = (element: XmlElement): string => element.name.slice(element.name.indexOf(':') + 1);
const list = (parent: XmlElement | undefined, write: (element: XmlElement) => string): string => [...elements(parent)].map(write).join(';');
const values = (element: XmlElement, ...names: string[]): string => names.map((name) => attribute(element, name) ?? '-').join(' ');
const position = (element: XmlElement): string => values(child(element, 'a:pos')!, 'x', 'y');
const guide = (element: XmlElement): string => values(element, 'name', 'fmla');

const handle = (element: XmlElement): string => `${position(element)} ${local(element) === 'ahXY'
  ? `xy ${values(element, 'gdRefX', 'minX', 'maxX', 'gdRefY', 'minY', 'maxY')}`
  : `polar ${values(element, 'gdRefR', 'minR', 'maxR', 'gdRefAng', 'minAng', 'maxAng')}`}`;

function path(element: XmlElement): string {
  const out = [`${attribute(element, 'fill') ?? 'norm'} ${attribute(element, 'stroke') === 'false' ? 0 : 1} ${values(element, 'w', 'h')}`];
  for (const command of elements(element)) {
    const letter = LETTERS[local(command)]!;
    if (letter === 'Z' && out.at(-1)!.startsWith('M')) continue; // a slip in the callouts with an accent bar
    const numbers = letter === 'A' ? values(command, 'wR', 'hR', 'stAng', 'swAng') : [...elements(command)].map((point) => values(point, 'x', 'y')).join(' ');
    out.push(numbers ? `${letter} ${numbers}` : letter);
  }
  return out.join(' ');
}

// The definitions have upDownArrow twice and forget upArrow. This is downArrow turned over.
const UP_ARROW = 'adj1 50000;adj2 50000|maxAdj2 */ 100000 h ss;a1 pin 0 adj1 100000;a2 pin 0 adj2 maxAdj2;dy2 */ ss a2 100000;y2 +- t dy2 0;dx1 */ w a1 200000;'
  + 'x1 +- hc 0 dx1;x2 +- hc dx1 0;dy1 */ x1 dy2 wd2;y1 +- y2 0 dy1|x1 b xy adj1 0 100000 - - -;l y2 xy - - - adj2 0 maxAdj2|3cd4 hc t;cd2 l y2;cd4 hc b;0 r y2|x1 y1 x2 b|'
  + 'norm 1 - - M l y2 L hc t L r y2 L x2 y2 L x2 b L x1 b L x1 y2 Z';

// A callout whose tip is inside of it has none in PowerPoint, where the definitions cut a notch.
const POINTED_OUTWARD = [['?: dxPos l xPos', 'min l xPos'], ['?: dxPos xPos r', 'max xPos r'], ['?: dyPos t yPos', 'min t yPos'], ['?: dyPos yPos b', 'max yPos b']] as const;
const WHOLE_ELLIPSE = [
  ['pang at2 sdx sdy;', 'pang at2 sdx sdy;away mod sdx sdy 0;edge */ w h 2;inside +- edge 0 away;'],
  ['swAng ?: swAng1 swAng1 swAng2;', 'swAng3 ?: swAng1 swAng1 swAng2;swAng ?: inside 21600000 swAng3;xTip ?: inside x1 xPos;yTip ?: inside y1 yPos;'],
  ['M xPos yPos L x1', 'M xTip yTip L x1'],
] as const;
const CORRECTED: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  wedgeRectCallout: POINTED_OUTWARD, wedgeRoundRectCallout: POINTED_OUTWARD, wedgeEllipseCallout: WHOLE_ELLIPSE,
  pie: [['|il ir it ib|', '|il it ir ib|']], // the text rectangle has two sides exchanged
};

function shape(element: XmlElement): string {
  const rect = child(element, 'a:rect');
  return [
    [...elements(child(element, 'a:avLst'))].map(guide).join(';').replaceAll(' val ', ' ').replaceAll(' cd2', ' 10800000'),
    list(child(element, 'a:gdLst'), guide),
    list(child(element, 'a:ahLst'), handle),
    list(child(element, 'a:cxnLst'), (site) => `${values(site, 'ang')} ${position(site)}`),
    rect ? values(rect, 'l', 't', 'r', 'b') : '',
    list(child(element, 'a:pathLst'), path),
  ].join('|').replace(/\s*(\n|\s)\s*/g, ' ');
}

for (const [source, target, name, what] of [
  ['presetShapeDefinitions.xml', 'preset-shapes.ts', 'PRESET_SHAPES', 'The preset shapes'],
  ['presetTextWarpDefinitions.xml', 'preset-warps.ts', 'PRESET_WARPS', 'The preset text warps'],
] as const) {
  const shapes = new Map([...elements(parseXml(readFileSync(join(directory, source))))].map((element) => [local(element), shape(element)]));
  if (name === 'PRESET_SHAPES') {
    shapes.set('upArrow', UP_ARROW);
    for (const [name, changes] of Object.entries(CORRECTED)) shapes.set(name, changes.reduce((text, [wrong, right]) => text.replace(wrong, right), shapes.get(name)!));
  }
  const sorted = [...shapes].sort(([a], [b]) => (a < b ? -1 : 1)), entries = (all: typeof sorted): string => all.map(([key, text]) => `  ${key}: '${text}',\n`).join('');
  const write = (file: string, content: string): void => writeFileSync(resolve(import.meta.dirname, '../../src/core/drawing/geometry', file), content);
  write(target, `// ${what} of DrawingML, made by tools/geometry/presets.ts from the definitions in ECMA-376 part 1. Do not edit.\n` +
    `// Read by presets.ts: adjustments | guides | handles | connection sites | text rectangle | paths.\n` +
    `export const ${name}: Readonly<Record<string, string>> = {\n${entries(sorted)}};\n`);
  if (name === 'PRESET_SHAPES') {
    const adjustments = sorted.map(([key, text]) => [key, text.slice(0, text.indexOf('|'))] as [string, string]).filter(([, text]) => text);
    write('preset-adjustments.ts', '// The adjustments that the preset shapes of DrawingML have of their own, made by tools/geometry/presets.ts from the definitions in ECMA-376\n' +
      '// part 1. Do not edit. They are in preset-shapes.ts as well, twenty times as large and only loaded where something is drawn.\n' +
      `export const PRESET_ADJUSTMENTS: Readonly<Record<string, string>> = {\n${entries(adjustments)}};\n`);
  }
  console.log(target, shapes.size);
}
