// What reads drawings, of either kind, and the fill of a page, which is one of the older kind. Charts, shapes and the pictures
// of other programs come along with it, so it is loaded only for a document that has any: `drawingsOf` of read.ts.
export { readBackgroundFill } from './background.ts';
export { readAlternative, readWordDrawing } from './drawings.ts';
export { PictReader } from './vml.ts';
