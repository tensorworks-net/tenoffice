// The looks that a person picks from Office's galleries, by name: styles for shapes, lines, pictures and letters, table styles,
// borders of pages, and what a theme is made of. For an interface to show, and to apply with the commands below; to be loaded when a gallery is
// opened. A picture of each: `./dev light node tools/gallery.ts picture-styles` (tools/drawing/galleries.ts).
import type { Edit } from '../../../document/op.ts';
import type { CharacterProps } from '../../../text/properties.ts';
import { textLength } from '../../../text/text.ts';
import type { Patch } from '../../../text/delta.ts';
import { builtInTableStyles } from '../../paint/table-styles.ts';
import { Draft } from '../draft.ts';
import { lookingIn, takesText } from '../look.ts';
import { selectedIn, type DrawingSelection } from '../places.ts';
import type { Choice } from './choice.ts';
import type { LetterChoice, LetterLooks } from './letters.ts';
import type { PictureChoice } from './pictures.ts';
import { endsOnly, type ShapeChoice } from './shapes.ts';

export { artBorders, borderChoices, type BorderChoice } from './borders.ts';
export type { Choice } from './choice.ts';
export { ARTISTIC, BRIGHTNESSES, RECOLORS, SATURATIONS, SHARPNESSES, TEMPERATURES, type EffectChoice, type RecolorChoice } from './corrections.ts';
export { LETTER_STYLES, type LetterChoice, type LetterLooks } from './letters.ts';
export { PICTURE_STYLES, type PictureChoice } from './pictures.ts';
export { LINE_STYLES, SHAPE_STYLES, type ShapeChoice } from './shapes.ts';
export { BACKGROUND_STYLES, COLOR_SCHEMES, FONT_SCHEMES, type BackgroundChoice, type ColorChoice, type FontChoice } from './themes.ts';

// For `setTableStyle`, under the headings of PowerPoint's menu.
export interface TableChoice extends Choice {
  readonly id: string;
}
const groupOf = (name: string): string => (/^(Light|Medium|Dark)/.exec(name)?.[1] ?? 'Best Match for Document');
export const tableStyles = (): readonly TableChoice[] => [...builtInTableStyles()].map(([id, { name = id }]) => ({ id, name, group: groupOf(name) }));

// Gives the selected shapes, lines and pictures a style: what they say themselves of their look goes, but for the ends of lines.
export function setShapeStyle<D>(document: D, selection: DrawingSelection, { style }: ShapeChoice): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    draft.patch(path, { style, fill: undefined, line: endsOnly(drawing.line), effects: undefined, scene3d: undefined });
  }
  return { ops: draft.ops, selection };
}

// The same for pictures. What they show, and how it is cut, stays.
export function setPictureStyle<D>(document: D, selection: DrawingSelection, { look }: PictureChoice): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    if (drawing.type === 'picture') draft.patch(path, { style: undefined, fill: undefined, line: undefined, effects: undefined, scene3d: undefined, ...look });
  }
  return { ops: draft.ops, selection };
}

// What letters have to be told to look like that and not like anything before: for text that is selected (`setCharacter`).
const NOTHING: { readonly [K in keyof Required<LetterLooks>]: null } = { color: null, fill: null, outline: null, effects: null, bold: null, spacing: null };
export const letterPatch = ({ character }: LetterChoice): Patch<CharacterProps> => ({ ...NOTHING, ...character });

// All of the text in the selected shapes. Its font, size and what else it is stay.
export function setLetterStyle<D>(document: D, selection: DrawingSelection, choice: LetterChoice): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    if (!takesText(drawing)) continue;
    draft.set([...path, 'body', 'scene3d'], choice.scene3d);
    const length = drawing.text ? textLength(drawing.text) : 0;
    if (length) draft.add({ path: [...path, 'text'], delta: [{ retain: length, props: letterPatch(choice) }] });
  }
  return { ops: draft.ops, selection };
}
