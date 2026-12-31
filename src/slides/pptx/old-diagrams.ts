// The diagrams of PowerPoint 2002 and 2003: organization charts, circles that overlap, pyramids. Newer versions leave them in
// a file as a frame that only names a group in the VML beside the slide, whose texts are parts in the form of .ppt files.
// Here they become groups of shapes: all that newer versions can do with them is to make that or SmartArt of them.
import type { Drawing, Group, ObjectFrame } from '../../core/drawing/model.ts';
import { forPart, keepXml, type ReadContext } from '../../core/drawing/ooxml/context.ts';
import { DamagedError } from '../../core/error.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import { VmlReader } from '../../core/ole/vml/index.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { EMPTY_TEXT, type RichText } from '../../core/text/text.ts';
import { T } from '../ppt/names.ts';
import { readBody, type TextContext } from '../ppt/text.ts';
import { NO_LEVEL, readFonts } from '../ppt/text-style.ts';
import { writeExtensions } from './extra.ts';

const NAMED = /legacyDrawing\b[^<>]{0,500}\bspid="([^"]+)"/;
const ORIGINAL_INK = '{E36435A6-CC8D-4A90-B196-8B3D513F2380}';

export function drawLegacy(drawings: readonly Drawing[], context: ReadContext): readonly Drawing[] {
  const nameOf = (drawing: Drawing): string | undefined => (drawing.type === 'object' ? NAMED.exec(drawing.extra ?? '')?.[1] : undefined);
  const part = context.package.related(context.source, 'vmlDrawing') ?? context.package.related(context.source, 'legacyDrawing');
  if (part === undefined) return drawings;
  let root: XmlElement | undefined;
  try {
    root = context.package.xml(part);
  } catch (error) {
    if (!(error instanceof DamagedError)) throw error;
    context.warn?.({ message: `Cannot read ${part}: ${error.message}`, where: context.source });
  }
  if (!root) return drawings;
  // Unlike the diagrams, annotations have no placeholder in the slide XML.
  const diagrams = drawings.some(nameOf), ink = elements(root, 'v:shape').some((shape) => child(shape, 'o:ink'));
  if (!diagrams && !ink) return drawings;
  const inside = forPart(context, part);
  const entries = new VmlReader(diagrams ? { ...inside, textBox: textReader(inside) } : inside).read(root);
  const groups = new Map<string, Group>();
  if (diagrams) for (const { element, drawing } of entries) {
    if (drawing.type !== 'group') continue;
    for (const id of [attribute(element, 'id'), attribute(element, 'o:spid')]) if (id && !groups.has(id)) groups.set(id, drawing);
  }
  const result = drawings.map((drawing) => {
    const name = nameOf(drawing), found = name && groups.get(name);
    return found ? toGroup(drawing as ObjectFrame, found.children, found.inner) : drawing;
  });
  // PowerPoint 16 ignores these annotations and drops their VML part on save. It can edit the
  // paths as freeforms and carries the original pen records through a save in a shape extension.
  if (ink) for (const { drawing, element, x, y } of entries) {
    if (drawing.type !== 'shape' || !drawing.frame || !child(element, 'o:ink')) continue;
    const extra = keepXml(xml('p:sp', null, writeExtensions({ [ORIGINAL_INK]: element })), inside);
    result.push({ ...drawing, id: context.ids!.another(), frame: { ...drawing.frame, x, y }, extra });
  }
  return result;
}

function toGroup({ id, name, description, frame }: ObjectFrame, children: readonly Drawing[], inner: Group['inner']): Group {
  // First comes a picture of nothing, which was the diagram's background.
  const seen = children.filter((child) => child.type !== 'picture' || child.image.media !== undefined);
  return {
    type: 'group', id, name, ...(description && { description }), ...(frame && { frame }), inner,
    children: seen.map((child, i) => ({ ...child, id: `${id}-${i + 1}` })),
  };
}

// Reads the texts that the shapes of a VML part have by the ids of relationships.
function textReader(context: ReadContext): (content: XmlElement) => RichText {
  const { package: file, source } = context, main = file.related('', 'officeDocument') ?? '', shared = file.related(main, 'legacyDocTextInfo');
  const inside = (part: string | undefined, type?: number): readonly OleRecord[] => {
    const [whole] = records((part !== undefined && file.data(part)) || new Uint8Array());
    if (!whole) return [];
    const found = type === undefined ? whole : findRecord(records(whole), type);
    return found ? records(found) : [];
  };
  const environment = inside(shared, T.Environment), collection = findRecord(environment, T.FontCollection);
  const style: TextContext = {
    fonts: collection ? readFonts(records(collection)) : [], newerFonts: [], bullet: () => undefined,
    level: () => NO_LEVEL, link: () => undefined, mark: () => '',
  };
  return (content) => readBody(inside(file.relationship(source, attribute(content, 'id'))?.target), style)?.text ?? EMPTY_TEXT;
}
