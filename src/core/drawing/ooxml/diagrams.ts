// Lays out the diagrams (SmartArt) of a document that were edited: Office's files have a drawing of each, for programs that
// cannot lay them out. It costs next to nothing where nobody has touched one.
import type { OfficeDocument, WriteOptions } from '../../document/document.ts';
import type { DrawnDiagram } from '../diagram/write.ts';
import type { DiagramFrame, Frame } from '../model.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { hasDrawnDiagrams, mapDrawnDiagrams, needsDiagramParts, needsDiagrams } from '../paint/load.ts';
import type { WriteContext } from './context.ts';

export type FindDiagram = NonNullable<WriteContext['diagram']>;
export type LayOut = (environment: Omit<DrawingEnvironment, 'presets'>) => FindDiagram;

// The document as a file can have it: what was changed on the shapes that a diagram is shown as, it says itself. `frameOf` is
// for those that do not say where they are.
export async function settleDiagrams<D extends OfficeDocument>(
  document: D, { onWarning }: Pick<WriteOptions, 'onWarning'> = {}, frameOf?: (diagram: DiagramFrame) => Frame | undefined,
): Promise<D> {
  if (!hasDrawnDiagrams(document)) return document;
  const [{ settle }, presets, repair] = await Promise.all([
    import('../diagram/settle.ts'), import('../geometry/presets.ts').then(({ loadPresets }) => loadPresets()),
    needsDiagramParts(document) ? import('./diagram-parts.ts') : undefined,
  ]);
  let { media } = document, isSame = true;
  const settled = mapDrawnDiagrams(document, (diagram) => {
    const { drawing, media: more, isPart } = settle(diagram, media, { frame: diagram.frame ?? frameOf?.(diagram), presets });
    if (more) media = { ...media, ...more };
    if (isPart) onWarning?.({ message: 'Some changes to single shapes of a SmartArt graphic are lost, for it was edited as a whole too', where: diagram.name ?? diagram.id });
    const complete = drawing.type === 'diagram' && repair?.completeDiagram(drawing, media);
    if (complete) {
      onWarning?.({ message: 'Missing SmartArt definitions were rebuilt. The appearance may differ', where: diagram.name ?? diagram.id });
      media = { ...media, ...complete.media };
      isSame = false;
      return complete.drawing;
    }
    isSame &&= drawing === diagram;
    return drawing;
  });
  return isSame ? document : { ...settled, media };
}

// Undefined if nothing is to be laid out.
export async function loadDiagrams(document: OfficeDocument): Promise<LayOut | undefined> {
  if (!needsDiagrams(document)) return undefined;
  const [{ drawDiagram }, presets] = await Promise.all([import('../diagram/write.ts'), import('../geometry/presets.ts').then(({ loadPresets }) => loadPresets())]);
  return (environment) => {
    const known = new Map<DiagramFrame, DrawnDiagram | undefined>(); // the frame asks for it, and animations of its boxes
    return (diagram) => {
      if (!known.has(diagram)) known.set(diagram, drawDiagram(diagram, document.media, { ...environment, presets }));
      return known.get(diagram);
    };
  };
}
