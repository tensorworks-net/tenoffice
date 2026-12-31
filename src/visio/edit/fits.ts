// What anyone may put into a drawing that is shared: what the model says, so that who draws it or writes it finds what they
// look for. Whether a master or a picture of that name is there is for `repair` and for whoever looks for it.
import { DOCUMENT, MORE } from '../../core/edit/shapes/document.ts';
import { EFFECTS, FILL, LINE } from '../../core/edit/shapes/drawing.ts';
import { between, either, fitsIn, later, listOf, NEVER, objectOf, only, recordOf, TEXT, XML, type Shape } from '../../core/edit/shapes/shape.ts';
import { charactersOf, COUNT, NUMBER, paragraphsOf, textOf } from '../../core/edit/shapes/text.ts';
import type { Cell, Cells, Connect, Contents, DrawingComment, DrawingSettings, Master, Row, Section, ShapeImage, Sheet, StyleSheet, ThemePart, VisioDocument, VisioField, VisioPage, VisioShape } from '../model.ts';
import { themeOf } from '../resolve/theme-part.ts';

type At<T, K extends keyof T> = Exclude<T[K], undefined>;

const FIELD = objectOf<Omit<VisioField, 'block'>>({ type: only('field'), field: TEXT, text: TEXT }, { id: TEXT });
const characters = charactersOf(FILL, LINE, EFFECTS), text = textOf(characters, paragraphsOf(NEVER, NEVER), FIELD);

const ANY_NUMBER = between(-Number.MAX_VALUE, Number.MAX_VALUE); // people count in cells whatever they like
const CELLS = recordOf(objectOf<Cell>({}, { value: either(ANY_NUMBER, TEXT), unit: TEXT, formula: TEXT, error: TEXT, refBy: listOf(TEXT) })) as Shape<Cells>, NAMES = recordOf(TEXT) as Shape<Readonly<Record<string, string>>>;
const ROW = objectOf<Row>({ cells: CELLS }, { name: TEXT, localName: TEXT, type: TEXT });
const SHEET = { cells: CELLS, sections: recordOf(objectOf<Section>({ rows: recordOf(ROW) as Shape<Section['rows']> }, { cells: CELLS })) as Shape<Sheet['sections']> };
const THEME: Shape<string> = { is: (xml) => typeof xml === 'string' && themeOf({ id: '', xml }) !== undefined }; // a part of a file as it is, with its declaration
const STYLED = { lineStyle: TEXT, fillStyle: TEXT, textStyle: TEXT, attributes: NAMES, extra: XML }, OWN_SHEET = objectOf<Sheet>(SHEET, STYLED);

const SHAPES: Shape<readonly VisioShape[]> = later(() => listOf(SHAPE));
const SHAPE = objectOf<VisioShape>({ ...SHEET, id: TEXT, type: only('shape', 'group', 'picture', 'guide') }, {
  ...STYLED, name: TEXT, universalName: TEXT, uniqueId: TEXT, master: TEXT, masterShape: TEXT, text, image: objectOf<ShapeImage>({}, { media: TEXT, object: TEXT, attributes: NAMES }), shapes: SHAPES, own: TEXT,
});
const CONTENTS = { id: TEXT, name: TEXT, sheet: OWN_SHEET, shapes: SHAPES };
const MORE_CONTENTS: { readonly [K in 'universalName' | 'extra' | 'contentExtra']: typeof TEXT | typeof XML } & { readonly connects: Shape<At<Contents, 'connects'>>; readonly attributes: typeof NAMES } = {
  universalName: TEXT, extra: XML, contentExtra: XML, attributes: NAMES, connects: listOf(objectOf<Connect>({ from: TEXT, to: TEXT }, { fromCell: TEXT, fromPart: COUNT, toCell: TEXT, toPart: COUNT })),
};

export const fits = fitsIn(objectOf<Omit<VisioDocument, 'kind'>>({
  ...DOCUMENT, pages: listOf(objectOf<VisioPage>(CONTENTS, { ...MORE_CONTENTS, behind: TEXT, board: objectOf<At<VisioPage, 'board'>>({ color: TEXT }, { roundness: only('sharp', 'round'), arrowType: only('sharp', 'round', 'elbow') }) })), masters: listOf(objectOf<Master>(CONTENTS, { ...MORE_CONTENTS, uniqueId: TEXT, baseId: TEXT })),
  styles: listOf(objectOf<StyleSheet>({ ...SHEET, id: TEXT, name: TEXT }, { ...STYLED, universalName: TEXT })),
}, {
  ...MORE, sheet: OWN_SHEET, themeParts: listOf(objectOf<ThemePart>({ id: TEXT, xml: THEME }, {})), colors: NAMES, extra: XML, own: TEXT,
  comments: listOf(objectOf<DrawingComment>({ id: TEXT, page: TEXT, author: TEXT, text: TEXT }, { shape: TEXT, initials: TEXT, date: TEXT, edited: TEXT, parent: TEXT, extra: XML })),
  settings: objectOf<DrawingSettings>({}, { lineStyle: TEXT, fillStyle: TEXT, textStyle: TEXT, guideStyle: TEXT, topPage: TEXT, extra: XML }),
}));
