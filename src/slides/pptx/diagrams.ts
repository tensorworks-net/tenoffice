// The diagrams of a presentation as they are now, for the file to have a drawing of those that were edited. Undefined if none
// was. They look as the slide, the layout, the master or the notes have it that they are on.
import { loadDiagrams, type FindDiagram } from '../../core/drawing/ooxml/diagrams.ts';
import type { Presentation, SlideBase } from '../model.ts';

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
