// The drawings of a presentation's slides and nothing else of them: enough to look at how shapes are drawn without the
// slides application. No layouts, no masters, no placeholders.
import * as charts from '../../src/core/chart/chartml/part.ts';
import { attribute, child, type XmlElement } from '../../src/core/package/xml.ts';
import { Package } from '../../src/core/package/opc.ts';
import type { OfficeDocument } from '../../src/core/document/document.ts';
import type { Drawing, ListStyle, TextField } from '../../src/core/drawing/model.ts';
import { OFFICE_THEME } from '../../src/core/drawing/office-theme.ts';
import { MediaReader } from '../../src/core/drawing/ooxml/context.ts';
import { readDrawings } from '../../src/core/drawing/ooxml/drawing.ts';
import { ShapeIds } from '../../src/core/drawing/ooxml/ids.ts';
import { readTableStyles } from '../../src/core/drawing/ooxml/table.ts';
import { readListStyle } from '../../src/core/drawing/ooxml/text.ts';
import { readTheme } from '../../src/core/drawing/ooxml/theme.ts';
import type { Theme } from '../../src/core/drawing/theme.ts';
import type { DrawingEnvironment } from '../../src/core/drawing/paint/environment.ts';
import { asListStyle, shapeParagraphs } from '../../src/core/drawing/paint/paragraphs.ts';
import { paintDrawings } from '../../src/core/drawing/paint/drawing.ts';
import { loadPainters, paintingWith } from '../../src/core/drawing/paint/load.ts';
import { paintScene, type Context } from '../../src/core/paint/canvas.ts';
import type { Images, LoadedImage } from '../../src/core/paint/images.ts';
import { decodeImage, fonts, paintOptions } from '../environment.ts';

export interface PlainSlide {
  readonly width: number;
  readonly height: number;
  readonly drawings: readonly Drawing[];
  readonly environment: DrawingEnvironment;
  readonly images: Images;
}

export async function readSlides(data: Uint8Array): Promise<PlainSlide[]> {
  const source = Package.read(data), main = '/ppt/presentation.xml', presentation = source.xml(main)!;
  const size = child(presentation, 'p:sldSz'), emu = (name: string): number => Number(attribute(size, name)) / 12700;
  const media = new MediaReader(source), context = (part: string) => ({ package: source, source: part, media, charts });
  const list = (parent: XmlElement, part: string): ListStyle | undefined => { const found = child(parent, 'p:defaultTextStyle'); return found && readListStyle(found, context(part)); };
  const defaults = list(presentation, main);
  const themePart = source.names.find((name) => /^\/ppt\/theme\/theme\d+\.xml$/.test(name)), theme: Theme = themePart ? readTheme(source.xml(themePart)!, context(themePart)) : OFFICE_THEME;
  const tablePart = source.names.find((name) => name === '/ppt/tableStyles.xml'), tables = tablePart ? readTableStyles(source.xml(tablePart)!, context(tablePart)).styles : {};

  const ids = [...(child(presentation, 'p:sldIdLst')?.children ?? [])].flatMap((node) => (typeof node === 'object' && 'attributes' in node ? [node.attributes['r:id']!] : []));
  const parts = ids.map((id) => source.relationships(main).find((link) => link.id === id)!.target).map((target) => (target.startsWith('/') ? target : `/ppt/${target}`));
  const slides = parts.map((part) => {
    const root = source.xml(part)!;
    return readDrawings(child(root, 'p:cSld', 'p:spTree'), { ...context(part), ids: new ShapeIds(root) });
  });

  const images = new Map<string, LoadedImage>();
  for (const [id, { type, data: bytes }] of Object.entries(media.media)) {
    if (!/^image\/(png|jpeg|gif|bmp)$/.test(type)) continue;
    try {
      const image = await decodeImage(bytes, type) as unknown as { width: number; height: number };
      images.set(id, { width: image.width, height: image.height, media: { type, data: bytes }, source: image as never });
    } catch { /* damaged pictures are left out */ }
  }
  const painters = await loadPainters({ content: { slides, theme } } as unknown as OfficeDocument);
  const environment: DrawingEnvironment = {
    fonts, theme, ...paintingWith(painters, media.media), colors: { theme: theme.colors },
    images: (id) => { const image = images.get(id); return image && { width: image.width * 0.75, height: image.height * 0.75 }; },
    tableStyle: (id) => tables[id],
    paragraphs: (text, { drawing, defaults: own, box, width }) => shapeParagraphs(text, {
      styles: [defaults, asListStyle(own), drawing.type === 'shape' ? drawing.listStyle : undefined], box, ...(width !== undefined && { width }), field: (field: TextField) => field.text,
    }, environment),
  };
  return slides.map((drawings) => ({ width: emu('cx'), height: emu('cy'), drawings, environment, images }));
}

export const paintSlide = (context: Context, { drawings, environment, images }: PlainSlide): void => paintScene(context, paintDrawings(drawings, environment), { ...paintOptions, images });
