// Text in EMF+ recordings: strings laid out in a box, and characters that each have their place.
import { multiply, rotation, solid, translation, type Matrix } from '../paint/scene.ts';
import { glyphText } from './charsets.ts';
import { brushColor } from './emfplus-brush.ts';
import type { Point, PlusBrush, PlusFont, PlusFormat, RectF } from './emfplus-objects.ts';
import type { PlusPlayer } from './emfplus.ts';
import { lineWidth, placeText, shownText, type TextLine } from './metafile-text.ts';

const MARGIN = 1 / 6;                      // of the font's size, left and right, unless the format says otherwise
const PLAIN: PlusFormat = { type: 'format', rtl: false, vertical: false, wrap: true, align: 0, lineAlign: 0, hotkey: 0, leading: MARGIN, trailing: MARGIN, tracking: 1.03 };
const CENTER = 1, FAR = 2;

// Sizes in pixels are in whatever unit the page has, like those without a unit.
function sizeOf(player: PlusPlayer, { size, unit }: PlusFont): number {
  const WORLD = 0, PIXEL = 2, { page, scale } = player.state;
  return unit === WORLD || unit === PIXEL ? size : (size * player.unit(unit) * scale) / (page || 1);
}

const lineOf = (player: PlusPlayer, text: string, font: PlusFont, brush: PlusBrush): TextLine => shownText(player.target.fonts, {
  text,
  font: { family: font.family, size: sizeOf(player, font), ...(font.bold && { bold: true }), ...(font.italic && { italic: true }) },
  fill: solid(brushColor(brush)),
  underline: font.underline,
  strike: font.strike,
});

function place(player: PlusPlayer, line: TextLine, frame: Matrix, x: number, y: number): void {
  const { fonts, recorder } = player.target;
  for (const item of placeText(fonts, line, frame, x, y)) recorder.add(item, player.clip);
}

export function drawString(player: PlusPlayer, text: string, font: PlusFont, brush: PlusBrush, [x, y, width, height]: RectF, format = PLAIN): void {
  const { fonts } = player.target;
  if (format.hotkey) text = text.replace(/&(.)/g, '$1');
  let frame = multiply(player.matrix, translation(x, y));
  if (format.vertical) {
    frame = multiply(frame, multiply(translation(width, 0), rotation(90)));
    [width, height] = [height, width];
  }
  const tracked = (text: string): TextLine => {
    const line = lineOf(player, text, font, brush);
    return { ...line, ...(format.rtl && { rtl: true }), spacing: ((format.tracking - 1) * lineWidth(fonts, line)) / (line.text.length || 1) };
  };
  const line = lineOf(player, '', font, brush), { ascent, descent, lineGap } = fonts.metrics(line.font), { size } = line.font;
  const before = format.leading * size, room = width - before - format.trailing * size;
  const measure = (text: string): number => lineWidth(fonts, { ...line, text }) * format.tracking;
  const lines = text.replace(/\0.*$/s, '').replaceAll('\t', '    ').split(/\r\n|\r|\n/).flatMap((text) => (format.wrap && width > 0 ? wrapped(text, room, measure) : [text]));

  const step = ascent + descent + lineGap, tall = lines.length * step;
  const top = format.lineAlign === CENTER ? (height - tall) / 2 : format.lineAlign === FAR ? height - tall : 0;
  for (const [i, text] of lines.entries()) {
    const shown = tracked(text), long = lineWidth(fonts, shown);
    const align = format.rtl ? FAR - format.align : format.align;
    const left = align === CENTER ? (width - long) / 2 : align === FAR ? width - long - before : before;
    place(player, shown, frame, left, top + i * step + ascent);
  }
}

// Words as long as there is room; a word that is longer than the line is cut.
function wrapped(text: string, room: number, measure: (text: string) => number): string[] {
  if (measure(text) <= room * 1.01) return [text]; // our fonts may be a little wider
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/(?<=[ \-\u3000-\u9fff\uac00-\ud7af])/)) {
    if (line && measure((line + word).trimEnd()) > room * 1.01) {
      lines.push(line.trimEnd());
      line = '';
    }
    line += word;
    while (!line.includes(' ') && line.length > 1 && measure(line) > room * 1.01) {
      let fits = 1;
      for (let step = line.length >> 1; step; step >>= 1) if (fits + step < line.length && measure(line.slice(0, fits + step)) <= room) fits += step;
      lines.push(line.slice(0, fits));
      line = line.slice(fits);
      if (lines.length > 10000) return lines;
    }
  }
  return [...lines, line.trimEnd()];
}

const CHARACTERS = 1, FIRST_PLACE_ONLY = 4; // DriverStringOptions…

export function drawDriverString(player: PlusPlayer, glyphs: string, font: PlusFont, brush: PlusBrush, options: number, places: readonly Point[], turn: Matrix): void {
  const text = options & CHARACTERS ? glyphs : glyphText(glyphs, font.family, player.target.fonts);
  const frame = multiply(player.matrix, turn);
  if (options & FIRST_PLACE_ONLY) {
    if (places[0]) place(player, lineOf(player, text, font, brush), frame, ...places[0]);
    return;
  }
  // What stands on one baseline, from left to right, is a line.
  for (let start = 0; start < text.length;) {
    let end = start + 1;
    while (end < text.length && places[end]![1] === places[start]![1] && places[end]![0] >= places[end - 1]![0]) end++;
    const part = text.slice(start, end), last = lineWidth(player.target.fonts, lineOf(player, part.at(-1)!, font, brush));
    const advances = Array.from(part, (_, i) => (start + i + 1 < end ? places[start + i + 1]![0] - places[start + i]![0] : last));
    place(player, { ...lineOf(player, part, font, brush), ...(part.length > 1 && { advances }) }, frame, ...places[start]!);
    start = end;
  }
}
