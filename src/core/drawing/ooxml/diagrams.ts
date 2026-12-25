// Lays out the diagrams (SmartArt) of a document that were edited: Office's files have a drawing of each, for programs that
// cannot lay them out. It costs nothing where nobody has touched one.
import type { OfficeDocument } from '../../document/document.ts';
import type { DrawnDiagram } from '../diagram/write.ts';
import type { DiagramFrame } from '../model.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { needsDiagrams } from '../paint/load.ts';
import type { WriteContext } from './context.ts';

export type FindDiagram = NonNullable<WriteContext['diagram']>;
export type LayOut = (environment: Omit<DrawingEnvironment, 'presets'>) => FindDiagram;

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
