// The diagrams of a workbook as they are now, for files to have a drawing of those that were edited. Undefined if none was.
// How large one is, its anchor says.
import type { WriteOptions } from '../core/document/document.ts';
import type { DiagramFrame, Drawing, Frame } from '../core/drawing/model.ts';
import { loadDiagrams, settleDiagrams, type FindDiagram } from '../core/drawing/ooxml/diagrams.ts';
import { hasDrawnDiagrams } from '../core/drawing/paint/load.ts';
import type { Sheet, SheetDrawing, Workbook } from './model.ts';

export async function findDiagrams(workbook: Workbook): Promise<FindDiagram | undefined> {
  const layOut = await loadDiagrams(workbook);
  if (!layOut) return undefined;
  const [{ writtenFonts: fonts }, { looksOf }, frameOf] = await Promise.all([import('../core/ole/art/measures.ts'), import('./layout/look.ts'), framesOf(workbook)]);
  const find = layOut({ fonts, theme: workbook.theme, colors: looksOf(workbook, fonts).colors });
  return (diagram) => {
    const frame = frameOf(diagram);
    return find(frame ? { ...diagram, frame } : diagram);
  };
}

// The workbook as a file can have it, before its diagrams are looked for.
export const settle = async (workbook: Workbook, options?: Pick<WriteOptions, 'onWarning'>): Promise<Workbook> =>
  (hasDrawnDiagrams(workbook) ? settleDiagrams(workbook, options, await framesOf(workbook)) : workbook);

async function framesOf(workbook: Workbook): Promise<(diagram: DiagramFrame) => Frame | undefined> {
  const [{ writtenFonts }, { frameOfDrawing }, { geometryOf }] = await Promise.all([import('../core/ole/art/measures.ts'), import('./layout/anchors.ts'), import('./layout/geometry.ts')]);
  const placed = new Map<Drawing, readonly [SheetDrawing, Sheet]>(workbook.sheets.flatMap((sheet) => (sheet.drawings ?? []).map((item) => [item.drawing, [item, sheet]] as const)));
  return (diagram) => {
    const [item, sheet] = placed.get(diagram) ?? [];
    return item && sheet && frameOfDrawing(item, geometryOf(workbook, sheet, writtenFonts));
  };
}
