// Some writers supply SmartArt data and the four relationship ids but omit the files for one or more of the
// definitions. Keep the editable outline and any saved drawing. The root point often names the missing definitions.
import type { Media } from '../../document/document.ts';
import { setEntry } from '../../entries.ts';
import { child } from '../../package/xml.ts';
import { drawnFrom, isEdited } from '../diagram-shapes.ts';
import { LAYOUTS } from '../edit/diagram/layouts/index.ts';
import { PARTS } from '../edit/diagram/parts.ts';
import type { DiagramFrame } from '../model.ts';
import { openDiagram, pointsOf } from './diagram-data.ts';

export function completeDiagram(diagram: DiagramFrame, media: Readonly<Record<string, Media>>) {
  const parts = { ...diagram.parts };
  if (!parts.data || (parts.layout && parts.style && parts.colors)) return undefined;
  const doc = pointsOf(openDiagram(diagram, media).parts.data).find(({ attributes }) => attributes['type'] === 'doc');
  const settings = child(doc, 'dgm:prSet')?.attributes;
  const ids = { layout: settings?.['loTypeId'], colors: settings?.['csTypeId'], style: settings?.['qsTypeId'] };
  const fallback = { layout: LAYOUTS.find(({ category }) => category === settings?.['loCatId'])?.id ?? 'default', colors: 'accent1_2', style: 'simple1' };
  const added: Record<string, Media> = {};
  for (const part of ['layout', 'colors', 'style'] as const) {
    if (parts[part]) continue;
    const id = ids[part]?.replace(/^.*\//, '').replace(/#\d+$/, ''), { type, of } = PARTS[part];
    let number = 1;
    while (Object.hasOwn(media, `${part}${number}.xml`)) number++;
    const name = `${part}${number}.xml`;
    setEntry(added, name, { type, data: (id ? of(id) : undefined) ?? of(fallback[part])! });
    parts[part] = name;
  }
  const drawn = diagram.drawn && parts.drawing && !isEdited(diagram)
    ? { ...diagram.drawn, parts: drawnFrom({ parts }).parts } : diagram.drawn;
  return { drawing: { ...diagram, parts, ...(drawn && { drawn }) }, media: added };
}
