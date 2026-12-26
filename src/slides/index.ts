// Presentations: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded
// when it is first needed. Showing them is in `tenoffice/slides/layout`, playing them in `tenoffice/slides/animate`.
export * from './model.ts';
export { PRESENTATION_FORMATS, read, write, type PresentationFormat } from './files.ts';
export { defaultNotesMaster, DEFAULT_THEME } from './blank.ts';
export { createPresentation, type Design, type NewPresentation, type PlaceDesign, type SheetDesign } from './create.ts';
export {
  animate, bullets, cell, chart, font, link, numbers, picture, solidFill, table,
  type Animated, type ChartOptions, type NewBackground, type NewCell, type NewSlide, type PictureOf, type PictureOptions, type SlideContent, type TableOptions,
} from './content.ts';
export { CHART_KINDS, type ChartKind } from '../core/chart/create.ts';
export { line, shape, textBox, type NewDrawing, type NewShape } from '../core/drawing/edit/insert.ts';
export type { Drawing, Effects, Fill, Frame, Geometry, GeometryCommand, Line, Picture, Shadow, Shape } from '../core/drawing/model.ts';
export type { Color } from '../core/color.ts';
export { pictureFrom } from '../core/drawing/edit/media.ts';
export { createTheme, type NewTheme } from '../core/drawing/office-theme.ts';
export { paragraph, run, type Blocks, type Content } from '../core/text/content.ts';
export { LINE_BREAK, plainText, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
