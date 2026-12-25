// Lays out the diagrams that were edited, for writing them as Office does, with a drawing of each.
import { drawDiagram } from '../../core/drawing/diagram/write.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import type { WriteContext } from '../../core/drawing/ooxml/context.ts';
import { writtenFonts } from '../../core/ole/art/measures.ts';
import { environmentFor } from '../layout/environment.ts';
import type { Presentation, SlideBase } from '../model.ts';
import { sheetAt } from '../resolve/index.ts';

// For the diagrams of a slide, a layout, a master or notes.
export async function diagramsOf(presentation: Presentation): Promise<(base: SlideBase) => WriteContext['diagram']> {
  const { slides, layouts, masters, notesMaster, media } = presentation, environment = { fonts: writtenFonts, presets: await loadPresets() };
  const paths = new Map<unknown, readonly (string | number)[]>([
    ...slides.flatMap((slide, i) => [[slide, ['slides', i]], [slide.notes, ['slides', i, 'notes']]] as const), ...Object.entries(layouts).map(([id, layout]) => [layout, ['layouts', id]] as const),
    ...Object.entries(masters).map(([id, master]) => [master, ['masters', id]] as const), [notesMaster, ['notesMaster']],
  ]);
  return (base) => {
    const path = paths.get(base), sheet = path && sheetAt(presentation, path);
    return sheet && ((diagram) => drawDiagram(diagram, media, environmentFor(sheet, environment)));
  };
}
