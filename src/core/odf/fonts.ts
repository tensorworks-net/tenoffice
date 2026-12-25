// The fonts of a document: <office:font-face-decls> (§3.14), and those that are in the file, as they are.
import type { FontInfo } from '../document/document.ts';
import { entryOf, setEntry } from '../entries.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import { familyOf } from './character.ts';
import type { OdfMediaReader } from './media.ts';
import type { OdfOutput } from './output.ts';
import type { OdfFile } from './package.ts';
import { defined, words } from './values.ts';

const FAMILIES = words<NonNullable<FontInfo['family']>>({ roman: 'roman', swiss: 'swiss', modern: 'modern', script: 'script', decorative: 'decorative', system: 'auto' });
const PITCHES = words<NonNullable<FontInfo['pitch']>>({ fixed: 'fixed', variable: 'variable' });
const POWERPOINT_FONT = 'application/x-fontdata'; // packed, as others do not read it
type Slot = keyof NonNullable<FontInfo['embedded']>;
const slotOf = (italic: boolean, bold: boolean): Slot => (italic ? (bold ? 'boldItalic' : 'italic') : bold ? 'bold' : 'regular');

// Further families in the list are what to take instead: 'Foundry Form Sans', 'Bell MT'.
function othersOf(families: string | undefined): string | undefined {
  const others = (families?.match(/'[^']*'|"[^"]*"|[^,;]+/g) ?? []).slice(1).map((name) => name.replaceAll(/['"]/g, '').trim()).filter(Boolean);
  return others.join(', ') || undefined;
}

export function readFonts(faces: Iterable<XmlElement>, file: OdfFile, media: OdfMediaReader): Record<string, FontInfo> | undefined {
  const fonts: Record<string, FontInfo> = {};
  for (const face of faces) {
    const { attributes } = face, name = familyOf(attributes['svg:font-family']) ?? attributes['style:name'];
    if (!name) continue;
    const embedded: Partial<Record<Slot, string>> = {};
    for (const source of elements(child(face, 'svg:font-face-src'), 'svg:font-face-uri')) {
      const id = media.add(file, source.attributes['xlink:href'], source), style = source.attributes['loext:font-style'], weight = source.attributes['loext:font-weight'];
      if (id !== undefined) embedded[slotOf(style === 'italic', weight === 'bold')] ??= id;
    }
    const info = defined<FontInfo>({
      alternative: othersOf(attributes['svg:font-family']),
      family: FAMILIES.read(attributes['style:font-family-generic']), pitch: PITCHES.read(attributes['style:font-pitch']), panose: attributes['svg:panose-1']?.split(/\s+/).map((digit) => Number(digit).toString(16).padStart(2, '0')).join('').toUpperCase(),
      charset: attributes['style:font-charset'] === 'x-symbol' ? '02' : undefined, embedded: Object.keys(embedded).length ? embedded : undefined,
    });
    if (Object.keys(info).length && (!entryOf(fonts, name) || info.embedded)) setEntry(fonts, name, { ...entryOf(fonts, name), ...info });
  }
  return Object.keys(fonts).length ? fonts : undefined;
}

export function describeFonts(fonts: Readonly<Record<string, FontInfo>> = {}, out: OdfOutput): void {
  for (const [name, { alternative, family, pitch, panose, charset, embedded }] of Object.entries(fonts)) {
    const sources = (Object.entries(embedded ?? {}) as [Slot, string][]).flatMap(([slot, id]) => {
      const link = entryOf(out.media.all, id)?.type === POWERPOINT_FONT ? undefined : out.media.link(id, undefined, 'Fonts');
      const { 'xlink:href': href, 'xlink:type': type } = link?.attributes ?? {};
      return link ? [xml('svg:font-face-uri', { 'xlink:href': href, 'xlink:type': type, 'loext:font-style': /italic/i.test(slot) ? 'italic' : 'normal', 'loext:font-weight': /bold/i.test(slot) ? 'bold' : 'normal' }, link.children, xml('svg:font-face-format', { 'svg:string': 'truetype' }))] : [];
    });
    out.describeFont(name, Object.fromEntries(Object.entries({
      'svg:font-family': alternative && [name, ...alternative.split(/[,;]/)].map((each) => `'${each.replaceAll("'", '').trim()}'`).join(', '),
      'style:font-family-generic': family && FAMILIES.write(family), 'style:font-pitch': pitch && PITCHES.write(pitch), 'svg:panose-1': panose?.match(/../g)?.map((digit) => Number.parseInt(digit, 16)).join(' '), 'style:font-charset': charset === '02' ? 'x-symbol' : undefined,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined)), sources.length ? [xml('svg:font-face-src', null, sources)] : []);
  }
}
