// Showing scenes, which is what every layout gives: on a canvas or as SVG. PDF is a module of its own, core/paint/pdf, for
// most who look at a document never ask for one.
//
//   const images = await loadImages(document.media, imagesIn(page.scene), { fonts });
//   paintScene(canvas.getContext('2d'), page.scene, { fonts, images });
export { paintScene, type Context, type PaintOptions } from './canvas.ts';
export { imagesIn, loadImages, type DecodeImage, type Images, type LoadedImage, type LoadOptions } from './images.ts';
export { toSvg, type SvgOptions } from './svg.ts';
export { itemBounds, sceneBounds } from './bounds.ts';
export { IDENTITY, invertMatrix, multiply, transformPoint, translation } from './scene.ts';
export type { GroupItem, ImageItem, Item, Matrix, Page, Paint, PathData, PathItem, Rect, Scene, TextItem } from './scene.ts';
export type { PageEnvironment, Pages } from './pages.ts';
