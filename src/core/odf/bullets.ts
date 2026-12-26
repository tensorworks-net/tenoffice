// List levels (§16.33 to §16.35) for text in shapes ↔ `Bullet`. In Word documents lists are definitions: word/odt/lists.ts.
import { entryOf } from '../entries.ts';
import type { Bullet, ParagraphProps } from '../text/properties.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import type { OdfTarget, OdfInput } from './context.ts';
import { familyOf } from './character.ts';
import { color, defined, integer, length, percent, round, toLength, toPercent } from './values.ts';

const NUMBERS: Readonly<Record<string, string>> = { '1': 'arabic', a: 'alphaLc', A: 'alphaUc', i: 'romanLc', I: 'romanUc' };
const FRAMES: Readonly<Record<string, readonly [string, string]>> = { Plain: ['', ''], Period: ['', '.'], ParenR: ['', ')'], ParenBoth: ['(', ')'] };
const EAST_ASIAN: Readonly<Record<string, string>> = { 'circleNumDbPlain': '①, ②, ③, ...', ea1ChsPlain: '一, 二, 三, ...', ea1JpnChsDbPeriod: '一, 二, 三, ...' };

export const levelOf = (list: XmlElement | undefined, level: number): XmlElement | undefined => {
  for (const element of elements(list)) if (integer(element.attributes['text:level']) === level + 1) return element;
  return undefined;
};

const PICTURE = 0.8;                       // how high one is beside text

// The bullet of a level, and the room for it, which comes on top of the paragraph's own indent.
export function readBullet(level: XmlElement | undefined, input: Pick<OdfInput, 'file' | 'styles' | 'media'>): (ListRoom & { readonly bullet: Bullet }) | undefined {
  if (!level) return undefined;
  const { attributes } = level, look = child(level, 'style:text-properties')?.attributes ?? {}, place = child(level, 'style:list-level-properties');
  const aligned = child(place, 'style:list-level-label-alignment')?.attributes;
  const width = aligned ? -(length(aligned['fo:text-indent']) ?? 0) : length(place?.attributes['text:min-label-width']) ?? 0;
  const space = aligned ? (length(aligned['fo:margin-left']) ?? 0) - width : length(place?.attributes['text:space-before']) ?? 0;
  const stated = look['fo:font-size'], size = percent(stated && /^[\d.]+$/.test(stated) ? `${stated}%` : stated ?? attributes['text:bullet-relative-size']), points = length(stated);
  const face = look['style:font-name'], font = familyOf(input.styles.font(face)?.attributes['svg:font-family'] ?? look['fo:font-family']) ?? face;
  const common = {
    color: look['style:use-window-font-color'] === 'true' ? 'text' as const : color(look['fo:color']),
    size: size !== undefined ? { relative: size } : points ? { points } : undefined,
    font: font || undefined,
  };
  let bullet: Bullet = { type: 'none' };
  if (level.name === 'text:list-level-style-bullet') {
    const text = withoutBats(attributes['text:bullet-char'], font);
    if (text) bullet = defined<Bullet>({ type: 'character', text, ...common, font: common.font ?? symbolFont(text) });
  } else if (level.name === 'text:list-level-style-image') {
    const picture = input.media.add(input.file, attributes['xlink:href'], level);
    if (picture) {
      const height = length(place?.attributes['fo:height']);
      bullet = defined<Bullet>({ type: 'picture', picture, size: height ? { points: Math.round((height / PICTURE) * 100) / 100 } : common.size });
    }
  } else if (attributes['style:num-format']) {
    const format = attributes['style:num-format'], before = attributes['style:num-prefix'] ?? '', after = attributes['style:num-suffix'] ?? '';
    const frame = Object.keys(FRAMES).find((name) => entryOf(FRAMES, name)![0] === before && entryOf(FRAMES, name)![1] === after) ?? (after ? 'Period' : 'Plain');
    const start = integer(attributes['text:start-value']), other = Object.keys(EAST_ASIAN).find((name) => entryOf(EAST_ASIAN, name) === format);
    bullet = defined<Bullet>({ type: 'number', scheme: other ?? (entryOf(NUMBERS, format) ?? 'arabic') + frame, start: start !== undefined && start !== 1 ? start : undefined, ...common });
  }
  return { bullet, space, width, ...(aligned && { aligned: true }) };
}

// The signs of StarBats, which went with StarOffice, are those of Windows' Latin letters where it is about bullets.
const withoutBats = (text: string | undefined, font: string | undefined): string | undefined =>
  (font?.toLowerCase() === 'starbats' ? text?.replace(/[\uf080-\uf0ff]/g, (sign) => new TextDecoder('windows-1252').decode(Uint8Array.of(sign.charCodeAt(0) & 0xff))) : text);

// Where nothing says of what font a sign is that only fonts of symbols have, LibreOffice takes its own one of these.
export const symbolFont = (text: string | undefined): string | undefined => (text && /^[\uf020-\uf0ff]/.test(text) ? 'Symbol' : undefined);

export interface LevelLook {
  readonly bullet: Bullet | undefined;
  readonly space: number;
  readonly width: number;
  readonly textSize?: number | undefined;  // of the text beside it, for bullets with a size in points: here they have a share of that
}

export interface ListRoom {
  readonly space: number;
  readonly width: number;
  readonly aligned?: boolean;              // said as the indents of paragraphs, which those that have their own do not take
}

// The room that a paragraph with a bullet has for it: how far that is from the edge, and the text's lines from there.
export function roomOf({ indentStart = 0, indentFirst = 0 }: ParagraphProps = {}): { readonly space: number; readonly width: number } {
  const width = Math.max(0, -indentFirst);
  return { space: round(indentStart - width), width: round(width) };
}

// A list style with these levels.
export const writeBullets = (levels: readonly LevelLook[], target: OdfTarget): string => target.book.add('L', (name) => writeLevels(name, levels, target));
export const writeLevels = (name: string | undefined, levels: readonly LevelLook[], target: OdfTarget): XmlElement =>
  xml('text:list-style', { 'style:name': name }, levels.map((look, i) => writeBullet(look, i, target)));

function writeBullet({ bullet = { type: 'none' }, space, width, textSize = 18 }: LevelLook, level: number, { out }: OdfTarget): XmlElement {
  const { size, font, color: tint } = bullet, common = { 'text:level': level + 1 };
  const place = xml('style:list-level-properties', { 'text:space-before': toLength(space), 'text:min-label-width': toLength(width) });
  const look = xml('style:text-properties', {
    'fo:font-family': (font && out.font(font)) || undefined, 'fo:color': tint && tint !== 'text' && !('auto' in tint) ? `#${out.rgb(tint).toLowerCase()}` : undefined, 'style:use-window-font-color': tint === 'text' ? 'true' : undefined,
    'fo:font-size': size && toPercent('relative' in size ? size.relative : size.points / textSize),
  });
  const link = bullet.type === 'picture' ? out.media.link(bullet.picture) : undefined;
  if (link) {
    const points = size && 'points' in size ? size.points : 12 * (size?.relative ?? 1);
    return xml('text:list-level-style-image', { ...common, ...link.attributes }, link.children,
      xml('style:list-level-properties', { ...place.attributes, 'style:vertical-pos': 'middle', 'style:vertical-rel': 'line', 'fo:width': toLength(points * PICTURE), 'fo:height': toLength(points * PICTURE) }));
  }
  if (bullet.type === 'number') {
    const scheme = bullet.scheme ?? 'arabicPeriod', format = Object.keys(NUMBERS).find((key) => scheme.startsWith(entryOf(NUMBERS, key)!)) ?? entryOf(EAST_ASIAN, scheme) ?? '1';
    const [before, after] = Object.entries(FRAMES).find(([name]) => scheme.endsWith(name))?.[1] ?? ['', '.'];
    return xml('text:list-level-style-number', {
      ...common, 'style:num-prefix': before || undefined, 'style:num-suffix': after || undefined, 'style:num-format': format, 'text:start-value': bullet.start,
    }, place, look);
  }
  if (bullet.type === 'none' || !bullet.type) return xml('text:list-level-style-number', { ...common, 'style:num-format': '' }, place);
  return xml('text:list-level-style-bullet', { ...common, 'text:bullet-char': bullet.text || '•' }, place, look);
}

const isAbout = (value: number | undefined, other: number): boolean => value !== undefined && Math.abs(value - other) < 1.5;

// LibreOffice's text begins where the room and both indents of the paragraph come together, and its next lines below that
// only if the paragraph does not hang itself. Such a one hangs twice, for what comes from PowerPoint says it in the list and
// the paragraph. The model has one place for all lines, that of the first. In our own files the paragraph says what is left
// to add. In those of others, OpenOffice's before 3 and PowerPoint's, it may say the same as the list, and mean it once.
const ADDING = /Tenoffice/, TOGETHER = /LibreOffice|Collabora/;

// Where the lines of a paragraph are when its list has room for the bullet, into which only one that shows its bullet hangs.
export function withRoom(props: ParagraphProps, { space, width, aligned }: ListRoom, { generator }: { readonly generator: string }, hangs = true): ParagraphProps {
  const { indentStart = 0, indentFirst = 0 } = props;
  if (aligned) return { ...props, indentStart: props.indentStart ?? round(space + width), indentFirst: props.indentFirst ?? (hangs ? -width : 0) };
  if (width && !ADDING.test(generator) && !TOGETHER.test(generator) && isAbout(props.indentStart, space + width) && isAbout(props.indentFirst, -width)) return props;
  const isTwice = hangs && indentFirst < 0 && indentStart + indentFirst + space >= 0 && !ADDING.test(generator);
  const start = round(indentStart + space + width + (isTwice ? indentFirst : 0)), first = round((isTwice ? 0 : indentFirst) - (hangs ? width : 0));
  return { ...props, ...((start || props.indentStart !== undefined) && { indentStart: start }), ...((first || props.indentFirst !== undefined) && { indentFirst: first }) };
}
