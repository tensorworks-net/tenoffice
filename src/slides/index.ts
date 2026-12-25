// Presentations: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded
// when it is first needed. Showing them is in `tenoffice/slides/layout`, playing them in `tenoffice/slides/animate`.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, type OpenOptions } from '../core/document/files.ts';
import type { Presentation } from './model.ts';

export * from './model.ts';
export { defaultNotesMaster, DEFAULT_THEME } from './blank.ts';
export { createPresentation, type Design, type NewPresentation, type PlaceDesign, type SheetDesign } from './create.ts';
export {
  animate, bullets, cell, chart, font, link, numbers, picture, solidFill, table,
  type Animated, type ChartOptions, type NewBackground, type NewCell, type NewSlide, type PictureOf, type PictureOptions, type SlideContent, type TableOptions,
} from './content.ts';
export { CHART_KINDS, type ChartKind } from '../core/chart/create.ts';
export { line, shape, textBox, type NewDrawing, type NewShape } from '../core/drawing/edit/insert.ts';
export { pictureFrom } from '../core/drawing/edit/media.ts';
export { createTheme, type NewTheme } from '../core/drawing/office-theme.ts';
export { paragraph, run, type Blocks, type Content } from '../core/text/content.ts';
export { LINE_BREAK, plainText, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';

const FORMATS = {
  pptx: async () => (await import('./pptx/index.ts')).pptx,
  pptm: async () => (await import('./pptx/index.ts')).pptm,
  potx: async () => (await import('./pptx/index.ts')).potx,
  potm: async () => (await import('./pptx/index.ts')).potm,
  ppsx: async () => (await import('./pptx/index.ts')).ppsx,
  ppsm: async () => (await import('./pptx/index.ts')).ppsm,
  ppt: async () => (await import('./ppt/index.ts')).ppt,
  pps: async () => (await import('./ppt/index.ts')).pps,
  pot: async () => (await import('./ppt/index.ts')).pot,
  odp: async () => (await import('./odp/index.ts')).odp,
  otp: async () => (await import('./odp/index.ts')).otp,
  fodp: async () => (await import('./odp/index.ts')).fodp,
} satisfies Record<string, () => Promise<Format<Presentation>>>;

export type PresentationFormat = keyof typeof FORMATS;
export const PRESENTATION_FORMATS = Object.keys(FORMATS) as readonly PresentationFormat[];
const FILES = { noun: 'presentation', formats: FORMATS, readAs: { ooxml: 'pptx' } } as const;

export const read = (data: Uint8Array, options?: OpenOptions): Promise<Presentation> => openFile(FILES, data, options);
export const write = (presentation: Presentation, format: PresentationFormat = 'pptx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, presentation, format, options);
