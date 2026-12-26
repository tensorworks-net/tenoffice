// What stands in space together: the members of a group, or the shapes of a diagram (SmartArt), before one camera.
import type { Media } from '../../../document/document.ts';
import { child, elements } from '../../../package/xml.ts';
import type { DiagramFrame, Frame, Group } from '../../model.ts';
import { openDiagram } from '../../ooxml/diagram-data.ts';
import { readStage } from '../../ooxml/scene.ts';
import type { Stage } from '../environment.ts';
import { viewOf } from './camera.ts';
import { depthOf } from './scene.ts';

// Undefined if they are seen straight on, or each by itself. `box` is where the group or diagram is.
export function stageOf(drawing: Group | DiagramFrame, box: Frame, media: Readonly<Record<string, Media>>): Stage | undefined {
  const scene3d = drawing.type === 'group' ? drawing.scene3d : sceneOf(drawing, media);
  return scene3d && isTurned(scene3d) ? { scene3d, box } : undefined;
}

const ANYWHERE: Frame = { x: 0, y: 0, width: 1, height: 1 };
export function isTurned(scene3d: string | undefined): boolean {
  const depth = depthOf(scene3d);
  return depth !== undefined && !viewOf(depth, ANYWHERE).isStraight;
}

// What somebody chose for the whole diagram is with the point that stands for it. Else it is that of its style.
function sceneOf(diagram: DiagramFrame, media: Readonly<Record<string, Media>>): string | undefined {
  const { data, style } = openDiagram(diagram, media).parts, whole = elements(child(data, 'dgm:ptLst'), 'dgm:pt').find(({ attributes }) => attributes['type'] === 'doc');
  return readStage(child(whole, 'dgm:spPr')) ?? readStage(style);
}
