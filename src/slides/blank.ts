// What PowerPoint starts with today: a master, its eleven layouts and the theme, and the master for notes.
import { entryOf } from '../core/entries.ts';
import type { Layout, Master, NotesMaster, Presentation } from './model.ts';
import type { Color } from '../core/color.ts';
import type { Frame, ListStyle, Placeholder, Shape, TextBody, TextField, TextLevel } from '../core/drawing/model.ts';
import { wholeUnits } from '../core/drawing/edit/transform.ts';
import { OFFICE_THEME_2023 } from '../core/drawing/office-theme.ts';
import type { ColorMap, Theme } from '../core/drawing/theme.ts';
import type { CharacterProps, ParagraphProps } from '../core/text/properties.ts';
import { embedded, paragraph, richText, type RichText } from '../core/text/text.ts';
import { emu } from '../core/units.ts';

export const DEFAULT_THEME = OFFICE_THEME_2023;

const COLOR_MAP: ColorMap = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hlink', folHlink: 'folHlink',
};
const TEXT: Color = { theme: 'tx1' }, MUTED: Color = { theme: 'tx1', changes: [['tint', 0.82]] };

// ---- text styles ----

const levels = (make: (level: number) => TextLevel): ListStyle => ({ levels: Array.from({ length: 9 }, (_, level) => make(level)) });
const font = (role: 'mj' | 'mn') => ({ latin: `+${role}-lt`, eastAsian: `+${role}-ea`, complex: `+${role}-cs` });
const character = (size: number, role: 'mj' | 'mn' = 'mn'): CharacterProps => ({ size, kerning: 12, color: TEXT, font: font(role) });
const common: ParagraphProps = { align: 'left', defaultTabSize: 72, rtl: false, eastAsianLineBreak: true, wordWrap: true, hangingPunctuation: true };

const plainText = levels((level) => ({ paragraph: { indentStart: level * 36, ...common }, character: character(18) }));
const LANGUAGE = '<a:defPPr><a:defRPr lang="en-US"/></a:defPPr>'; // PowerPoint always writes it, and takes nothing from there
const defaultText: ListStyle = { ...plainText, extra: LANGUAGE };
const titleStyle: ListStyle = {
  levels: [{ paragraph: { ...common, lineSpacing: { multiple: 0.9 }, spaceBefore: 0, bullet: { type: 'none' } }, character: character(44, 'mj') }],
};
const bodyStyle = levels((level) => ({
  paragraph: {
    ...common, indentStart: 18 + level * 36, indentFirst: -18, lineSpacing: { multiple: 0.9 }, spaceBefore: level ? 5 : 10,
    bullet: { type: 'character', text: '•', font: 'Arial' },
  },
  character: character([28, 24, 20][level] ?? 18),
}));

// Text without bullets, each level in its size.
const unmarked = (sizes: readonly number[], paragraphs: ParagraphProps = {}, look: CharacterProps = {}): ListStyle => levels((level) => ({
  paragraph: { indentStart: level * 36, indentFirst: 0, ...paragraphs, bullet: { type: 'none' } },
  character: { size: sizes[level] ?? sizes.at(-1)!, ...look },
}));
const sized = (...sizes: number[]): ListStyle => levels((level) => ({ character: { size: sizes[level] ?? sizes.at(-1)! } }));

// ---- shapes ----

const frame = (x: number, y: number, width: number, height: number): Frame => ({ x: emu(x), y: emu(y), width: emu(width), height: emu(height) });

type Kind = Placeholder['type'];
type Look = Partial<Pick<Shape, 'frame' | 'body' | 'listStyle' | 'text' | 'name'>>;

// Shapes numbered from 2 on, for the tree that holds them is 1.
const place = (...shapes: readonly (Omit<Shape, 'id' | 'type'>)[]): Shape[] => shapes.map((shape, i) => ({ type: 'shape', id: String(i + 2), ...shape }));

const PROMPTS: RichText = richText(['Click to edit Master text styles', 'Second level', 'Third level', 'Fourth level', 'Fifth level'].map((text, level) => paragraph(text, level ? { level } : {})));
const FIRST_PROMPT = richText('Click to edit Master text styles');

function holder(type: Kind, name: string, place: Omit<Placeholder, 'type'> = {}, look: Look = {}): Omit<Shape, 'id' | 'type'> {
  const text = type === 'title' || type === 'centeredTitle' ? richText('Click to edit Master title style') : type === 'subtitle' ? richText('Click to edit Master subtitle style')
    : type === 'picture' ? richText('Click icon to add picture') : PROMPTS;
  return { name, placeholder: { type, ...place }, locks: ['group'], text, body: {}, ...look };
}

const slideNumber: TextField = { type: 'field', id: '{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}', field: 'slidenum', text: '‹#›' };
const NUMBER = richText([paragraph([embedded(slideNumber)])]);
const title = (look?: Look, place?: Omit<Placeholder, 'type'>) => holder('title', 'Title 1', place, look);
const footers = (first: number) => [
  holder('date', `Date Placeholder ${first}`, { size: 'half', index: 10 }, { text: richText() }),
  holder('footer', `Footer Placeholder ${first + 1}`, { size: 'quarter', index: 11 }, { text: richText() }),
  holder('slideNumber', `Slide Number Placeholder ${first + 2}`, { size: 'quarter', index: 12 }, { text: NUMBER }),
];

// ---- the master and its layouts, for slides of 13⅓ by 7½ inches ----

const rectangle = { geometry: { preset: 'rect' } } as const;
const small = (align: 'left' | 'center' | 'right'): ListStyle => ({ levels: [{ paragraph: { align }, character: { size: 12, color: MUTED } }] });
const insets: TextBody = { direction: 'horizontal', insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, columnsRtl: false };
const masterShapes = place(
  { ...holder('title', 'Title Placeholder 1', {}, { frame: frame(838200, 365125, 10515600, 1325563), body: { ...insets, anchor: 'center', fit: { type: 'text' } } }), ...rectangle },
  { ...holder('body', 'Text Placeholder 2', { index: 1 }, { frame: frame(838200, 1825625, 10515600, 4351338), body: { ...insets, fit: { type: 'text' } } }), ...rectangle },
  { ...holder('date', 'Date Placeholder 3', { size: 'half', index: 2 }, { frame: frame(838200, 6356350, 2743200, 365125), body: { ...insets, anchor: 'center' }, listStyle: small('left'), text: richText() }), ...rectangle },
  { ...holder('footer', 'Footer Placeholder 4', { size: 'quarter', index: 3 }, { frame: frame(4038600, 6356350, 4114800, 365125), body: { ...insets, anchor: 'center' }, listStyle: small('center'), text: richText() }), ...rectangle },
  { ...holder('slideNumber', 'Slide Number Placeholder 5', { size: 'quarter', index: 4 }, { frame: frame(8610600, 6356350, 2743200, 365125), body: { ...insets, anchor: 'center' }, listStyle: small('right'), text: NUMBER }), ...rectangle },
);

const caption = {
  title: title({ frame: frame(839788, 457200, 3932237, 1600200), body: { anchor: 'bottom' }, listStyle: { levels: [{ character: { size: 32 } }] } }),
  text: holder('body', 'Text Placeholder 3', { size: 'half', index: 2 }, { frame: frame(839788, 2057400, 3932237, 3811588), listStyle: unmarked([16, 14, 12, 10]), text: FIRST_PROMPT }),
};
const heading = unmarked([24, 20, 18, 16], {}, { bold: true });
const vertical: TextBody = { direction: 'eastAsian' };

const LAYOUTS: readonly (readonly [type: string, name: string, shapes: Shape[]])[] = [
  ['title', 'Title Slide', place(
    holder('centeredTitle', 'Title 1', {}, { frame: frame(1524000, 1122363, 9144000, 2387600), body: { anchor: 'bottom' }, listStyle: { levels: [{ paragraph: { align: 'center' }, character: { size: 60 } }] } }),
    holder('subtitle', 'Subtitle 2', { index: 1 }, { frame: frame(1524000, 3602038, 9144000, 1655762), listStyle: unmarked([24, 20, 18, 16], { align: 'center' }) }),
    ...footers(3))],
  ['obj', 'Title and Content', place(title(), holder('object', 'Content Placeholder 2', { index: 1 }), ...footers(3))],
  ['secHead', 'Section Header', place(
    title({ frame: frame(831850, 1709738, 10515600, 2852737), body: { anchor: 'bottom' }, listStyle: { levels: [{ character: { size: 60 } }] } }),
    holder('body', 'Text Placeholder 2', { index: 1 }, { frame: frame(831850, 4589463, 10515600, 1500187), listStyle: unmarked([24, 20, 18, 16], {}, { color: MUTED }), text: FIRST_PROMPT }),
    ...footers(3))],
  ['twoObj', 'Two Content', place(
    title(),
    holder('object', 'Content Placeholder 2', { size: 'half', index: 1 }, { frame: frame(838200, 1825625, 5181600, 4351338) }),
    holder('object', 'Content Placeholder 3', { size: 'half', index: 2 }, { frame: frame(6172200, 1825625, 5181600, 4351338) }),
    ...footers(4))],
  ['twoTxTwoObj', 'Comparison', place(
    title({ frame: frame(839788, 365125, 10515600, 1325563) }),
    holder('body', 'Text Placeholder 2', { index: 1 }, { frame: frame(839788, 1681163, 5157787, 823912), body: { anchor: 'bottom' }, listStyle: heading, text: FIRST_PROMPT }),
    holder('object', 'Content Placeholder 3', { size: 'half', index: 2 }, { frame: frame(839788, 2505075, 5157787, 3684588) }),
    holder('body', 'Text Placeholder 4', { size: 'quarter', index: 3 }, { frame: frame(6172200, 1681163, 5183188, 823912), body: { anchor: 'bottom' }, listStyle: heading, text: FIRST_PROMPT }),
    holder('object', 'Content Placeholder 5', { size: 'quarter', index: 4 }, { frame: frame(6172200, 2505075, 5183188, 3684588) }),
    ...footers(6))],
  ['titleOnly', 'Title Only', place(title(), ...footers(2))],
  ['blank', 'Blank', place(...footers(1))],
  ['objTx', 'Content with Caption', place(
    caption.title, holder('object', 'Content Placeholder 2', { index: 1 }, { frame: frame(5183188, 987425, 6172200, 4873625), listStyle: sized(32, 28, 24, 20) }), caption.text, ...footers(4))],
  ['picTx', 'Picture with Caption', place(
    caption.title, holder('picture', 'Picture Placeholder 2', { index: 1 }, { frame: frame(5183188, 987425, 6172200, 4873625), listStyle: unmarked([32, 28, 24, 20]) }), caption.text, ...footers(4))],
  ['vertTx', 'Title and Vertical Text', place(title(), holder('body', 'Vertical Text Placeholder 2', { vertical: true, index: 1 }, { body: vertical }), ...footers(3))],
  ['vertTitleAndTx', 'Vertical Title and Text', place(
    title({ name: 'Vertical Title 1', frame: frame(8724900, 365125, 2628900, 5811838), body: vertical }, { vertical: true }),
    holder('body', 'Vertical Text Placeholder 2', { vertical: true, index: 1 }, { frame: frame(838200, 365125, 7734300, 5811838), body: vertical }), ...footers(3))],
];

// ---- notes ----

// A master for notes pages, which a presentation gets with its first notes.
export function defaultNotesMaster(presentation: Pick<Presentation, 'notesWidth' | 'notesHeight' | 'width' | 'height' | 'themes' | 'masters' | 'masterOrder'>): NotesMaster {
  const { notesWidth: width = 540, notesHeight: height = 720 } = presentation;
  const image = Math.min(width * 0.8, (height * 0.3375 * presentation.width) / presentation.height), high = (image * presentation.height) / presentation.width;
  const placed = (x: number, y: number, width: number, height: number): Frame => ({ x: wholeUnits(x), y: wholeUnits(y), width: wholeUnits(width), height: wholeUnits(height) });
  const edge = (x: number, y: number): Frame => placed(x * width, y * height, width * 0.4333, height * 0.0502);
  const tiny = (align: 'left' | 'right'): ListStyle => ({ levels: [{ paragraph: { align }, character: { size: 12 } }] });
  return {
    theme: entryOf(presentation.masters, presentation.masterOrder[0] ?? '')?.theme ?? Object.keys(presentation.themes)[0] ?? 'theme1',
    colorMap: COLOR_MAP,
    background: { style: { index: 1001, color: { theme: 'bg1' } } },
    shapes: place(
      { ...holder('header', 'Header Placeholder 1', { size: 'quarter' }, { frame: edge(0, 0), listStyle: tiny('left'), text: richText() }), ...rectangle },
      { ...holder('date', 'Date Placeholder 2', { index: 1 }, { frame: edge(0.5662, 0), listStyle: tiny('right'), text: richText() }), ...rectangle },
      { ...holder('slideImage', 'Slide Image Placeholder 3', { index: 2 }, { frame: placed((width - image) / 2, height * 0.125, image, high) }), ...rectangle, line: { width: 1, fill: { type: 'solid', color: { preset: 'black' } } } },
      { ...holder('body', 'Notes Placeholder 4', { size: 'quarter', index: 3 }, { frame: placed(width * 0.1, height * 0.4813, width * 0.8, height * 0.3938) }), ...rectangle },
      { ...holder('footer', 'Footer Placeholder 5', { size: 'quarter', index: 4 }, { frame: edge(0, 0.9498), body: { anchor: 'bottom' }, listStyle: tiny('left'), text: richText() }), ...rectangle },
      { ...holder('slideNumber', 'Slide Number Placeholder 6', { size: 'quarter', index: 5 }, { frame: edge(0.5662, 0.9498), body: { anchor: 'bottom' }, listStyle: tiny('right'), text: NUMBER }), ...rectangle },
    ).map(({ text, body, ...shape }) => (shape.placeholder?.type === 'slideImage' ? shape : { ...shape, body: body!, text: text! })),
    textStyle: levels((level) => ({ paragraph: { indentStart: level * 36, ...common }, character: character(12) })),
  };
}

// ---- what damaged files lack ----

// PowerPoint offers to repair a presentation in which there is no master, or no layout for a slide to stand on. It gets empty ones,
// and all looks as it did.
export function withLayouts(presentation: Presentation): Presentation {
  const { masters, layouts, themes, masterOrder } = presentation;
  if (masterOrder.some((id) => entryOf(masters, id)?.layouts.some((layout) => entryOf(layouts, layout)))) return presentation;
  const known = masterOrder.find((id) => entryOf(masters, id)), id = known ?? 'master';
  const master = entryOf(masters, id) ?? { theme: Object.keys(themes)[0] ?? 'theme1', colorMap: COLOR_MAP, shapes: [] };
  return {
    ...presentation, masterOrder: known === undefined ? [id] : masterOrder, masters: { ...masters, [id]: { ...master, layouts: ['layout'] } },
    layouts: { ...layouts, layout: { master: id, type: 'blank', name: 'Blank', shapes: [] } }, themes: Object.keys(themes).length ? themes : { theme1: DEFAULT_THEME },
  };
}

// ---- the whole ----

export interface BlankOptions {
  readonly width?: number;                 // default 960 by 540: 16 to 9
  readonly height?: number;
  readonly theme?: Theme;
}

export function blankPresentation({ width = 960, height = 540, theme = DEFAULT_THEME }: BlankOptions = {}): Presentation {
  const scaleX = width / 960, scaleY = height / 540;
  const fitted = (shapes: readonly Shape[]): Shape[] => shapes.map((shape) => (shape.frame && (scaleX !== 1 || scaleY !== 1)
    ? { ...shape, frame: { x: shape.frame.x * scaleX, y: shape.frame.y * scaleY, width: shape.frame.width * scaleX, height: shape.frame.height * scaleY } } : shape));
  const master = '2147483648', layoutId = (i: number): string => String(2147483649 + i);
  const layouts: Record<string, Layout> = Object.fromEntries(LAYOUTS.map(([type, name, shapes], i) => [layoutId(i), { master, type, name, shapes: fitted(shapes) }]));
  const only: Master = {
    theme: 'theme1', colorMap: COLOR_MAP, layouts: LAYOUTS.map((_, i) => layoutId(i)), background: { style: { index: 1001, color: { theme: 'bg1' } } },
    shapes: fitted(masterShapes), titleStyle, bodyStyle, otherStyle: defaultText,
  };
  return {
    kind: 'slides', width, height, notesWidth: 540, notesHeight: 720, slides: [], layouts, masters: { [master]: only }, masterOrder: [master], themes: { theme1: theme },
    defaultText, tableStyles: {}, defaultTableStyle: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', media: {}, properties: {},
  };
}
