// Showing scenes, which is what every layout gives: on a canvas or as SVG. PDF is a module of its own, core/paint/pdf, for
// most who look at a document never ask for one.
//
//   const images = await loadImages(document.media, imagesIn(page.scene), { fonts });
//   paintScene(canvas.getContext('2d'), page.scene, { fonts, images });
export { paintScene, type Context, type PaintOptions } from './canvas.ts';
export { imagesIn, loadImages, type DecodeImage, type Images, type LoadedImage, type LoadOptions } from './images.ts';
export { toSvg, type SvgOptions } from './svg.ts';
export { itemBounds, sceneBounds } from './bounds.ts';
export { IDENTITY, invertMatrix, multiply, rectPath, rotation, solid, transformPoint, translation } from './scene.ts';
export type {
  Blend, Effect, Font, GradientPaint, GradientStop, GroupItem, ImageFilter, ImageItem, Item, Matrix, Page, Paint, PathCommand, PathData, PathItem,
  PatternPaint, Rect, Scene, Stroke, Tag, TextItem,
} from './scene.ts';
export type { PageEnvironment, Pages } from './pages.ts';
