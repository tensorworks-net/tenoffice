// The diagrams of a document as they are now, for files to have a drawing of those that were edited. Undefined if none was.
import { loadDiagrams, type FindDiagram } from '../core/drawing/ooxml/diagrams.ts';
import type { WordDocument } from './model.ts';

export { settleDiagrams } from '../core/drawing/ooxml/diagrams.ts'; // before they are looked for

export async function findDiagrams(document: WordDocument): Promise<FindDiagram | undefined> {
  const layOut = await loadDiagrams(document), { theme, settings: { colorMap } } = document;
  if (!layOut) return undefined;
  const { writtenFonts } = await import('../core/ole/art/measures.ts');
  return layOut({ fonts: writtenFonts, theme, colors: { theme: theme.colors, ...(colorMap && { map: colorMap }) } });
}
