// The diagrams of a workbook as they are now, for files to have a drawing of those that were edited. Undefined if none was.
// How large one is, its anchor says.
import type { Drawing } from '../core/drawing/model.ts';
import { loadDiagrams, type FindDiagram } from '../core/drawing/ooxml/diagrams.ts';
import type { Sheet, SheetDrawing, Workbook } from './model.ts';

export async function findDiagrams(workbook: Workbook): Promise<FindDiagram | undefined> {
  const layOut = await loadDiagrams(workbook);
  if (!layOut) return undefined;
  const [{ writtenFonts: fonts }, { frameOfDrawing }, { geometryOf }, { looksOf }] = await Promise.all([
    import('../core/ole/art/measures.ts'),
    import('./layout/drawings.ts'),
    import('./layout/geometry.ts'),
    import('./layout/look.ts'),
  ]);
  const find = layOut({ fonts, theme: workbook.theme, colors: looksOf(workbook, fonts).colors });
  const placed = new Map<Drawing, readonly [SheetDrawing, Sheet]>(
    workbook.sheets.flatMap((sheet) => (sheet.drawings ?? []).map((item) => [item.drawing, [item, sheet]] as const)),
  );
  return (diagram) => {
    const [item, sheet] = placed.get(diagram) ?? [];
    return find(item && sheet ? { ...diagram, frame: frameOfDrawing(item, geometryOf(workbook, sheet, fonts)) } : diagram);
  };
}
