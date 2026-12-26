// What a selection has to be like that somebody else has sent: `PresenceOptions.isSelection`.
import type { TextPosition } from '../../document/op.ts';
import type { DrawingSelection, Place } from '../../drawing/edit/places.ts';
import type { CellSelection } from '../../drawing/edit/table.ts';
import type { MathSelection } from '../../math/caret.ts';
import type { MathPlace } from '../../math/model.ts';
import type { TextSelection } from '../../text/edit/selection.ts';
import { between, either, listOf, objectOf, TEXT, type Shape } from './shape.ts';

const INDEX = between(0, 1e12), PATH = listOf(either(TEXT, INDEX)) as Shape<TextPosition['path']>;
export const PLACE = objectOf<Place>({ path: PATH }, {});
const POSITION = objectOf<TextPosition>({ path: PATH, offset: INDEX }, {});
const IN_EQUATION = objectOf<MathPlace>({ row: listOf(INDEX), offset: INDEX }, {});

export const isTextSelection = objectOf<Omit<TextSelection, 'pending'>>({ anchor: POSITION, focus: POSITION }, { equation: objectOf<MathSelection>({ anchor: IN_EQUATION, focus: IN_EQUATION }, {}) }).is;
export const isDrawingSelection = objectOf<DrawingSelection>({ drawings: listOf(PLACE) }, {}).is;
export const isCellSelection = objectOf<CellSelection>({ anchor: PLACE, focus: PLACE }, {}).is; // of a table on a slide
