// VML, the XML form of the binary drawings: `new VmlReader(context)` for each part, whose `read` gives the drawings in an
// element; `writeVmlObject` for the embedded objects of Word, which are still written in it.
export { VmlReader, type VmlDrawing } from './read.ts';
export { writeVmlObject } from './write.ts';
export { readHtml } from './html.ts';
export { length, readStyle, type Style as VmlStyle } from './values.ts';
