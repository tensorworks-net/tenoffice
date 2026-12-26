// The shapes of a diagram (SmartArt) whose file has no drawing of it, or that was edited.
import type { Media } from '../../document/document.ts';
import type { DiagramFrame, Shape } from '../model.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { layOutDiagram } from './layout.ts';
import { settledDiagram } from './settle.ts';
import { diagramSource } from './source.ts';

// In the diagram's own coordinates. None if a part is missing or damaged.
export function diagramShapes(given: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment): readonly Shape[] {
  const source = diagramSource(...settledDiagram(given, media)), { id, frame } = given;
  return source && frame ? layOutDiagram(source, frame.width, frame.height, environment, `${id}/`) : [];
}
