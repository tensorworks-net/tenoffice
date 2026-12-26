// Office Art, the drawings of the binary formats (MS-ODRAW). To read: take the drawing group's record for the pictures
// (`ArtPictures`) and what holds for all shapes (`readDefaults`), then for each drawing `readShapes` for its records and
// `readDrawings` with an `ArtHost`, the application's part in it, for our model.
export { ArtPictures, ArtPictureStore } from './blips.ts';
export { colorOf, readColor, type SchemeColor } from './color.ts';
export { PATTERN, PICTURE } from './fill.ts';
export { artArray, kindOf, readProperties, writeProperties, type ArtArray, type ArtProps } from './properties.ts';
export { openMetro, openPart, type OpenedPart } from './metro.ts';
export { readDefaults, readDrawings, readLook, readSingle, type ArtHost, type Box } from './read.ts';
export {
  allShapes, CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, DG_CONTAINER, DGG_CONTAINER, readBackground, readGroup, readShape, readShapes, SP_CONTAINER, SPGR_CONTAINER,
  type ArtDrawing, type ArtRect, type ArtShape,
} from './shapes.ts';

// To write: one `ArtPictureStore` and one `ArtNumbers` for the document, `writeDrawings` with an `ArtWriteHost` for each
// drawing, and `writeGroupContainer` when all are done.
export { ArtNumbers, rectOf, writeDrawings, writeGroupContainer, writeSingle, type ArtWriteHost, type WrittenDrawing } from './write.ts';
export { fillOf, lineOf, NO_CENTER, propertiesOf } from './properties-of.ts';
// For what these formats have no shapes for, such as charts: how it was painted, as shapes, with the measures of Office's fonts.
export { writtenFonts } from './measures.ts';
export { sceneShapes } from './scene.ts';
export { drawnMedia, sceneEmf } from './scene-emf.ts';
export { linkProps, withLink } from './links.ts';
export { withColor, withoutStyle, withoutTheme } from './themed.ts';
export { writeMetro, writePart, type SmallPackage } from './metro-write.ts';
export { isEnough, isFillEnough } from './enough.ts';
// Groups as the formats have them, for a host to write instead of what it has: see there.
export { closeGroup, fillGroup } from './frames.ts';
