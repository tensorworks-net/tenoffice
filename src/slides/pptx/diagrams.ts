// The diagrams of a presentation as they are now, for the file to have a drawing of those that were edited. Undefined if none
// was. They look as the slide, the layout, the master or the notes have it that they are on.
import { isEdited } from '../../core/drawing/diagram-shapes.ts';
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { loadDiagrams, type FindDiagram } from '../../core/drawing/ooxml/diagrams.ts';
import type { Presentation, SlideBase, TimeNode, Timing } from '../model.ts';

export { settleDiagrams } from '../../core/drawing/ooxml/diagrams.ts'; // before they are looked for

export async function findDiagrams(presentation: Presentation): Promise<((base: SlideBase) => FindDiagram | undefined) | undefined> {
  const layOut = await loadDiagrams(presentation);
  if (!layOut) return undefined;
  const [{ writtenFonts: fonts }, { environmentFor }, { sheetAt }] = await Promise.all([import('../../core/ole/art/measures.ts'), import('../layout/environment.ts'), import('../resolve/index.ts')]);
  const { slides, layouts, masters, notesMaster } = presentation;
  const paths = new Map<unknown, readonly (string | number)[]>([
    ...slides.flatMap((slide, i) => [[slide, ['slides', i]], [slide.notes, ['slides', i, 'notes']]] as const), ...Object.entries(layouts).map(([id, layout]) => [layout, ['layouts', id]] as const),
    ...Object.entries(masters).map(([id, master]) => [master, ['masters', id]] as const), [notesMaster, ['notesMaster']],
  ]);
  return (base) => {
    const path = paths.get(base), sheet = path && sheetAt(presentation, path);
    return sheet && layOut(environmentFor(sheet, { fonts }));
  };
}

// Animations with the ids that the boxes of these diagrams get in the file. Those of one that nobody has edited are its own, and
// one that has become a group can only be animated as a whole.
export function withBoxIds({ root, builds, ...rest }: Timing, shapes: readonly Drawing[], diagram: FindDiagram | undefined): Timing {
  const drawings = new Map(Array.from(everyDrawing(shapes), (drawing) => [drawing.id, drawing]));
  const named = (node: TimeNode): TimeNode => {
    const { target, children, followers } = node, { part, ...whole } = target ?? {}, drawing = part && 'diagram' in part ? drawings.get(target!.shape ?? '') : undefined;
    const box = drawing?.type === 'diagram' && isEdited(drawing) ? diagram?.(drawing)?.boxId((part as { readonly diagram: string }).diagram) : undefined;
    return {
      ...node, ...(drawing?.type === 'group' && { target: whole }), ...(box !== undefined && { target: { ...target, part: { ...part, diagram: box } } }),
      ...(children && { children: children.map(named) }), ...(followers && { followers: followers.map(named) }),
    };
  };
  const left = builds?.filter(({ type, shape }) => type !== 'diagram' || drawings.get(shape)?.type !== 'group');
  return { ...rest, ...(root && { root: named(root) }), ...(left?.length && { builds: left }) };
}
