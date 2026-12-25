// The preset patterns of DrawingML. Those that are lines are hatches in OpenDocument, all others pictures of 8 × 8 pixels.
import { resolveColor, toHex, type Color } from '../color.ts';
import type { Fill } from '../drawing/model.ts';
import { PATTERN_SIZE, PATTERNS } from '../drawing/paint/patterns.ts';
import { entryOf } from '../entries.ts';
import { decodePng, encodePng } from '../image/png.ts';
import { sniff } from '../image/sniff.ts';
import { xml } from '../package/xml.ts';
import type { OdfOutput } from './output.ts';
import { angle, length, opacityOf, round, toLength, type Attributes } from './values.ts';

type Pattern = Extract<Fill, { type: 'pattern' }>;
type Out = Record<string, string | undefined>;

// DrawingML's patterns that are lines, by direction (degrees counterclockwise from horizontal), and whether they cross.
const HATCHES: readonly (readonly [preset: string, style: 'single' | 'double', rotation: number, distance: number])[] = [
  ['ltHorz', 'single', 0, 3], ['ltVert', 'single', 90, 3], ['ltUpDiag', 'single', 45, 3], ['ltDnDiag', 'single', 135, 3], ['smGrid', 'double', 0, 3], ['openDmnd', 'double', 45, 5],
  ['horz', 'single', 0, 6], ['vert', 'single', 90, 6], ['wdUpDiag', 'single', 45, 6], ['wdDnDiag', 'single', 135, 6], ['lgGrid', 'double', 0, 6], ['diagCross', 'double', 45, 6],
  ['narHorz', 'single', 0, 1.5], ['narVert', 'single', 90, 1.5], ['dkHorz', 'single', 0, 2], ['dkVert', 'single', 90, 2], ['dkUpDiag', 'single', 45, 2], ['dkDnDiag', 'single', 135, 2],
  ['upDiag', 'single', 45, 6], ['dnDiag', 'single', 135, 6], ['cross', 'double', 0, 6],
];

export function patternOf(attributes: Attributes): string {
  const text = attributes['draw:rotation'], rotation = (360 - (angle(text, true) ?? 0)) % 180;
  const style = attributes['draw:style'] === 'single' ? 'single' : 'double', distance = length(attributes['draw:distance']) ?? 3;
  const turned = style === 'double' ? rotation % 90 : rotation, turn = style === 'double' ? 90 : 180;
  let best = HATCHES[0]!, least = Infinity;
  for (const hatch of HATCHES) {
    if (hatch[1] !== style) continue;
    const apart = Math.abs(hatch[2] - turned), off = Math.min(apart, turn - apart) * 10 + Math.abs(hatch[3] - Math.min(distance, 6));
    if (off < least) [best, least] = [hatch, off];
  }
  return best[0];
}

export function writePattern(pattern: Pattern, out: Out, output: OdfOutput): void {
  const { preset, foreground, background } = pattern, hatch = HATCHES.find(([name]) => name === preset), clear = opacityOf(background) < 0.05;
  if (!hatch) return writeTile(pattern, out, output);
  const [, style, rotation, distance] = hatch;
  out['draw:fill'] = 'hatch';
  out['draw:fill-hatch-name'] = output.define('Hatch', (name, shown) => xml('draw:hatch', {
    'draw:name': name, 'draw:display-name': shown, 'draw:style': style, 'draw:color': `#${output.rgb(foreground).toLowerCase()}`, 'draw:distance': toLength(distance), 'draw:rotation': rotation * 10,
  }));
  out['draw:fill-hatch-solid'] = clear ? 'false' : 'true';
  if (!clear) out['draw:fill-color'] = `#${output.rgb(background).toLowerCase()}`;
}

// ---- pictures ----

const SIDE = 8;
const rowsOf = (preset: string): number[] => (entryOf(PATTERNS, preset) ?? PATTERNS['pct50']!).match(/../g)!.map((row) => parseInt(row, 16));
let byRows: ReadonlyMap<string, string> | undefined;

function writeTile({ preset, foreground, background }: Pattern, out: Out, output: OdfOutput): void {
  const colors = [background, foreground].map((color) => resolveColor(color, output.colors)), data = new Uint8Array(SIDE * SIDE * 4);
  for (const [y, row] of rowsOf(preset).entries()) {
    for (let x = 0; x < SIDE; x++) {
      const [red, green, blue, alpha] = colors[row & (128 >> x) ? 1 : 0]!;
      data.set([red, green, blue, Math.round(alpha * 255)], (y * SIDE + x) * 4);
    }
  }
  const called = colors.map((color) => `${toHex(color)}${color[3] < 1 ? Math.round(color[3] * 100) : ''}`).join('-');
  const link = output.media.add(`pattern-${preset}-${called}.png`, { type: 'image/png', data: encodePng({ width: SIDE, height: SIDE, data }) });
  Object.assign(out, {
    'draw:fill': 'bitmap', 'style:repeat': 'repeat', 'draw:fill-image-ref-point': 'top-left', 'draw:fill-image-width': toLength(PATTERN_SIZE), 'draw:fill-image-height': toLength(PATTERN_SIZE),
    'draw:fill-image-name': output.define('Bitmap', (name, shown) => xml('draw:fill-image', { 'draw:name': name, 'draw:display-name': shown, ...link.attributes }, link.children)),
  });
}

// The pattern that a picture is, if it is one.
export function patternIn(data: Uint8Array): Pattern | undefined {
  const { type, width, height } = sniff(data) ?? {};
  if (type !== 'image/png' || width !== SIDE || height !== SIDE) return undefined;
  let pixels: Uint8Array;
  try {
    pixels = decodePng(data).data;
  } catch {
    return undefined;
  }
  const at = (i: number): string => pixels.subarray(i * 4, i * 4 + 4).join(' '), colors = [...new Set(Array.from({ length: SIDE * SIDE }, (_item, i) => at(i)))];
  if (colors.length !== 2) return undefined;
  // The first of two presets that look the same is the one that Office offers.
  byRows ??= new Map(Object.entries(PATTERNS).map(([name, rows]) => [rows, name] as const).toReversed());
  for (const [front, back] of [colors, colors.toReversed()]) {
    const rows = Array.from({ length: SIDE }, (_row, y) => Array.from({ length: SIDE }, (_item, x) => (at(y * SIDE + x) === front ? 128 >> x : 0)).reduce((sum, bit) => sum + bit, 0).toString(16).padStart(2, '0')).join('');
    const preset = byRows.get(rows);
    if (preset) return { type: 'pattern', preset, foreground: colorOf(front!), background: colorOf(back!) };
  }
  return undefined;
}

function colorOf(pixel: string): Color {
  const [red = 0, green = 0, blue = 0, alpha = 255] = pixel.split(' ').map(Number), rgb = toHex([red, green, blue, 1]);
  return alpha === 255 ? { rgb } : { rgb, changes: [['alpha', round(alpha / 255, 3)]] };
}
