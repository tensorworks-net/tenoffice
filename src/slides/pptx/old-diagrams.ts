// The diagrams of PowerPoint 2002 and 2003: organization charts, circles that overlap, pyramids. Newer versions leave them in
// a file as a frame that only names a group in the VML beside the slide, whose texts are parts in the form of .ppt files.
// Here they become groups of shapes: all that newer versions can do with them is to make that or SmartArt of them.
import type { Drawing, Group, ObjectFrame } from '../../core/drawing/model.ts';
import { forPart, type ReadContext } from '../../core/drawing/ooxml/context.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import { VmlReader } from '../../core/ole/vml/index.ts';
import { attribute, type XmlElement } from '../../core/package/xml.ts';
import { EMPTY_TEXT, type RichText } from '../../core/text/text.ts';
import { T } from '../ppt/names.ts';
import { readBody, type TextContext } from '../ppt/text.ts';
import { NO_LEVEL, readFonts } from '../ppt/text-style.ts';

const NAMED = /legacyDrawing\b[^<>]{0,500}\bspid="([^"]+)"/;

export function drawOldDiagrams(drawings: readonly Drawing[], context: ReadContext): readonly Drawing[] {
  const nameOf = (drawing: Drawing): string | undefined => (drawing.type === 'object' ? NAMED.exec(drawing.extra ?? '')?.[1] : undefined);
  if (!drawings.some(nameOf)) return drawings;
  const part = context.package.related(context.source, 'vmlDrawing') ?? context.package.related(context.source, 'legacyDrawing');
  const root = part === undefined ? undefined : context.package.xml(part);
  if (!root) return drawings;
  const inside = forPart(context, part!), text = textReader(inside);
  const groups = new VmlReader({ ...inside, textBox: text }).read(root);
  return drawings.map((drawing) => {
    const name = nameOf(drawing);
    const found = name && groups.find(({ element }) => name === attribute(element, 'id') || name === attribute(element, 'o:spid'))?.drawing;
    return found && found.type === 'group' ? toGroup(drawing as ObjectFrame, found.children, found.inner) : drawing;
  });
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
