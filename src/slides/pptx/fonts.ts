// The fonts that are in the file, p:embeddedFontLst (19.2.1.9). PowerPoint takes them as Embedded OpenType only.
import type { FontInfo } from '../../core/document/document.ts';
import { readTarget, relateMedia, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { lookFrom, readFace, writeFace } from '../../core/drawing/ooxml/fonts.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { EOT_FILE, packedFont } from '../../core/fonts/eot.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';

const FACES = ['regular', 'bold', 'italic', 'boldItalic'] as const;

export function readEmbeddedFonts(presentation: XmlElement, fonts: Record<string, FontInfo>, context: ReadContext): void {
  for (const element of elements(child(presentation, 'p:embeddedFontLst'), 'p:embeddedFont')) {
    const font = child(element, 'p:font'), name = font?.attributes['typeface'];
    const embedded: Partial<Record<(typeof FACES)[number], string>> = {};
    for (const face of FACES) {
      const { media } = readTarget(child(element, `p:${face}`)?.attributes['r:id'], context);
      if (media !== undefined) embedded[face] = media;
    }
    readFace(font, context);
    if (name && name !== '__proto__' && Object.keys(embedded).length) setEntry(fonts, name, { ...entryOf(fonts, name), embedded });
  }
}

export function writeEmbeddedFonts(
  { fonts = {}, ...context }: WriteContext, failed: (name: string) => void,
): XmlElement | undefined {
  const { package: file, source } = context, list: XmlElement[] = [];
  for (const [name, info] of Object.entries(fonts)) {
    const faces = FACES.flatMap((face) => {
      const id = info.embedded?.[face], media = id === undefined ? undefined : context.media.get(id);
      if (!media) return [];
      if (media.type === EOT_FILE) return [xml(`p:${face}`, { 'r:id': relateMedia(id, context, 'font') })];
      const data = packedFont(media);
      if (!data) return failed(name), [];
      let number = 1;
      while (file.has(`/ppt/fonts/font${number}.fntdata`)) number++;
      const part = `/ppt/fonts/font${number}.fntdata`;
      file.set(part, EOT_FILE, data);
      return [xml(`p:${face}`, { 'r:id': file.relate(source, 'font', part) })];
    });
    if (faces.length) list.push(xml('p:embeddedFont', null, writeFace('p:font', name, lookFrom(name, info)), faces));
  }
  return list.length ? xml('p:embeddedFontLst', null, list) : undefined;
}
