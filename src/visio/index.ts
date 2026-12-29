// Visio's drawings: `read` opens a file, `write` saves it in the format asked for. Each format is loaded when it is first
// needed. `createDrawing` makes a new one; how it is changed is in visio/edit, and how it is seen in visio/layout.
export * from './model.ts';
export { blankDrawing } from './blank.ts';
export { blankBoard, boardLook, isBoard, toBoard, type BoardLook, type NewBoard } from './board.ts';
export { createDrawing, type NewConnector, type NewDrawing, type NewDrawingPage, type NewLine, type NewShape } from './create.ts';
export { read, VISIO_FORMATS, write, type VisioFormat } from './files.ts';
export { LINE_BREAK, plainText, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
