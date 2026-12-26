// Drawings for texts and sheets, and those that come from there: the form is that of core/edit/clipboard.ts.
import type { Edit, Path } from '../../../core/document/op.ts';
import { copies, Draft, type DrawingSelection } from '../../../core/drawing/edit/index.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { bringDrawings, clipOf, type DrawingClip } from '../../../core/edit/clipboard.ts';
import type { Presentation } from '../../model.ts';
import { sheetOf, type Sheet } from '../../resolve/index.ts';
import { mapUses } from '../carry.ts';
import type { Clip } from '../clip.ts';
import { ownStyles, released } from '../drawings.ts';
import { shift } from '../paste.ts';

// With all that they take from their places on the slide and from its defaults. Links to slides lead nowhere there. Undefined for tables: in a text
// they are tables too, and cells in a sheet, which is what HTML makes of them.
export function sharedDrawings({ content }: Clip): DrawingClip | undefined {
  const [slide] = content.slides;
  if (!slide?.shapes.length || slide.shapes.some(({ type }) => type === 'table')) return undefined;
  const sheet = sheetOf(content, slide);
  return clipOf(mapUses(slide.shapes.map((drawing) => alone(drawing, sheet)), { slide: () => undefined }), content.media);
}

function alone(drawing: Drawing, sheet: Sheet): Drawing {
  const free = released(drawing, sheet);
  if (free.type === 'group') return { ...free, children: free.children.map((child) => alone(child, sheet)) };
  return drawing.type === 'shape' && free.type === 'shape' && free.text ? { ...free, listStyle: ownStyles(drawing, sheet, []) } : free;
}

// In the middle of the slide, for where they were in a text or a sheet says nothing here.
export function pasteShared(document: Presentation, list: Path, clip: DrawingClip): Edit<DrawingSelection> {
  const draft = new Draft(document), { drawings } = copies(mapUses(bringDrawings(draft, clip), { slide: () => undefined })), there = draft.get<readonly Drawing[]>(list) ?? [];
  const [x, y] = shift(drawings, there, document, [document.width / 2, document.height / 2]);
  draft.insert(list, there.length, drawings.map((drawing) => ({ ...drawing, frame: { ...drawing.frame!, x: drawing.frame!.x + x, y: drawing.frame!.y + y } })));
  return { ops: draft.ops, selection: { drawings: drawings.map((_, i) => ({ path: [...list, there.length + i] })) } };
}
