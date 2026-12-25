// What may be put into drawings, charts, SmartArt, texts and themes by anybody who shares a document, as schemas: for the
// `fits` that an application gives its editor. An application makes one schema of these and of what is its own, and asks
// `fitsAt(schema, place, value)`. What fits can be laid out and written without an error, whatever it looks like.
export { colorMap, THEME } from './theme.ts';
export { drawing, tableStyle } from './drawing.ts';
export { chart } from './chart.ts';
export { color, effects, fill, frame, image, line, look, reference } from './look.ts';
export { body, character, field, link, listStyle, math, paragraph, plain, richText, type Embeds } from './text.ts';
export { count, level, markup, number } from './values.ts';
