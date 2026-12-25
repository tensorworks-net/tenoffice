// Showing scenes, which is what every layout gives: on a canvas or as SVG. PDF is a module of its own, core/paint/pdf, for
// most who look at a document never ask for one.
//
//   await showPage(canvas, page, { media: document.media, fonts, scale });
//
// and to have more of a say, or no canvas of a page:
//
//   const images = await loadImages(document.media, imagesIn(page.scene), { fonts });
//   paintScene(context, page.scene, { fonts, images });
export { paintScene, type Context, type PaintOptions } from './canvas.ts';
export { imagesIn, loadImages, type DecodeImage, type Images, type LoadedImage, type LoadOptions } from './images.ts';
export { PIXELS_PER_POINT, showPage, type ShowOptions } from './show.ts';
export { stackPages, type PagePoint, type PageStack, type StackOptions } from './stack.ts';
export { toSvg, type SvgOptions } from './svg.ts';
export { itemBounds, sceneBounds } from './bounds.ts';
export { IDENTITY, invertMatrix, multiply, rectPath, rotation, solid, transformPoint, translation } from './scene.ts';
export type {
  Blend, Effect, Font, GradientPaint, GradientStop, GroupItem, ImageFilter, ImageItem, Item, Matrix, Page, Paint, PathCommand, PathData, PathItem,
  PatternPaint, Rect, Scene, Stroke, Tag, TextItem,
} from './scene.ts';
export type { PageEnvironment, Pages } from './pages.ts';
