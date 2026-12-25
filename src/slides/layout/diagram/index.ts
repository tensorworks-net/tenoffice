// Between the texts of a diagram's points, which are what is edited, and the shapes that show them. `hitTest` finds a shape,
// `caretAt`, `selectionRects` and `moveLine` speak of shapes too: [...diagram, 'shapes', 3, 'text']. A command wants
// [...diagram, 'content', 'points', 1, 'text']. To be loaded when somebody begins to write in a diagram.
import type { Path, TextPosition } from '../../../core/document/op.ts';
import { get } from '../../../core/document/op.ts';
import { placesOf, pointAt, shownIn } from '../../../core/drawing/diagram/showing.ts';
import type { DiagramFrame } from '../../../core/drawing/model.ts';
import { asGroup } from '../../../core/drawing/paint/drawing.ts';
import type { TextContext } from '../../../core/text/edit/context.ts';
import { rangeOf } from '../../../core/text/edit/selection.ts';
import { isParagraph, locate, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { Presentation } from '../../model.ts';
import { sheetAt, type Sheet } from '../../resolve/index.ts';
import { environmentFor, type SlideEnvironment } from '../environment.ts';

// The diagram that a path leads into, by the name of what follows it there.
function diagramAt({ presentation }: Sheet, path: Path, part: string): { readonly diagram: DiagramFrame; readonly at: Path; readonly rest: Path } | undefined {
  const depth = path.lastIndexOf(part), at = path.slice(0, depth), diagram = depth > 0 ? get(presentation, at) as DiagramFrame | undefined : undefined;
  return diagram?.type === 'diagram' ? { diagram, at, rest: path.slice(depth + 1) } : undefined;
}

export function toPoint(sheet: Sheet, { path, offset }: TextPosition, environment: SlideEnvironment): TextPosition | undefined {
  const found = diagramAt(sheet, path, 'shapes');
  if (!found) return undefined;
  const { diagram, at, rest: [index] } = found, shape = asGroup(diagram, environmentFor(sheet, environment)).children[index as number];
  const place = shape && pointAt(diagram, shownIn(diagram, sheet.presentation.media), { shape: shape.id, offset });
  return place && { path: [...at, 'content', 'points', place.point, 'text'], offset: place.offset };
}

export function toShape(sheet: Sheet, { path, offset }: TextPosition, environment: SlideEnvironment): TextPosition | undefined {
  const found = diagramAt(sheet, path, 'content');
  if (!found) return undefined;
  const { diagram, at, rest: [, point] } = found, { children } = asGroup(diagram, environmentFor(sheet, environment));
  for (const place of placesOf(diagram, shownIn(diagram, sheet.presentation.media), { point: point as number, offset })) {
    const index = children.findIndex(({ id }) => id === place.shape);
    if (index >= 0) return { path: [...at, 'shapes', index, 'text'], offset: place.offset };
  }
  return undefined;
}

// For the commands on formatting, in place of `TEXT`: what the layout made of a point's text, which says nothing of it itself.
export function inDiagrams(environment: SlideEnvironment): TextContext<Presentation> {
  const shown = (document: Presentation, path: Path): Paragraph | undefined => {
    const sheet = sheetAt(document, path), place = sheet && toShape(sheet, { path, offset: 0 }, environment), found = place && diagramAt(sheet, place.path, 'shapes');
    const shape = found && asGroup(found.diagram, environmentFor(sheet!, environment)).children[found.rest[0] as number], text = shape?.type === 'shape' ? shape.text : undefined;
    const block = text && text.blocks[locate(text, place!.offset).index];
    return block && isParagraph(block) ? block : undefined;
  };
  return {
    ranges: (document, selection) => [rangeOf(document, selection)],
    paragraph: (document, path, { props }) => ({ ...shown(document, path)?.props, ...props }),
    character(document, path, _, own) {
      const [first] = (get(document, path) as RichText).blocks, said = new Set(Object.keys((first && isParagraph(first) && first.content[0]?.props) || {}));
      return { ...Object.fromEntries(Object.entries(shown(document, path)?.content[0]?.props ?? {}).filter(([key]) => !said.has(key))), ...own };
    },
  };
}
