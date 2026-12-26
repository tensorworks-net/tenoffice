// Drawings of a sheet on the clipboard: for the other documents of this library as drawings, which no longer take anything from cells,
// and for other programs as a page and as text. To be loaded before something is copied, for the browser does not wait for it then.
import { toBase64 } from '../../../core/base64.ts';
import { luminance, resolveColor } from '../../../core/color.ts';
import type { Media } from '../../../core/document/document.ts';
import { textNodes, type TextLooks } from '../../../core/drawing/edit/text-html.ts';
import type { Drawing, Shape } from '../../../core/drawing/model.ts';
import { mergeCharacter } from '../../../core/drawing/list-style.ts';
import { resolveLook } from '../../../core/drawing/paint/look.ts';
import { asListStyle, cascadeCharacter, cascadeParagraph } from '../../../core/drawing/paint/paragraphs.ts';
import { clipOf, withDrawings, type DrawingClip } from '../../../core/edit/clipboard.ts';
import { entryOf } from '../../../core/entries.ts';
import { html, writeHtml } from '../../../core/html/write.ts';
import type { XmlNode } from '../../../core/package/xml.ts';
import { sceneBounds } from '../../../core/paint/bounds.ts';
import { toSvg } from '../../../core/paint/svg.ts';
import type { Clipboard } from '../../../core/text/edit/input/clipboard.ts';
import { plainText } from '../../../core/text/text.ts';
import { frameOfDrawing } from '../../layout/anchors.ts';
import { withCellTexts } from '../../layout/cell-text.ts';
import { withCells } from '../../layout/chart-data.ts';
import { cellsFor, drawingEnvironment, FORMAT_TEXTS, paintDrawings, type PlacedDrawing } from '../../layout/drawings.ts';
import type { SheetEnvironment } from '../../layout/environment.ts';
import { geometryOf } from '../../layout/geometry.ts';
import type { SheetDrawing, Workbook } from '../../model.ts';

const PIXEL = 0.75;                        // points
const SEEN = /^image\/(?:png|jpeg|gif|webp|svg\+xml)$/; // by any program that shows pages

export interface CopiedDrawings {
  readonly clipboard: Clipboard;
  readonly clip: DrawingClip;              // the same that `drawingsFrom` gives, for as long as it is the last
}

export function copyDrawings(workbook: Workbook, index: number, items: readonly SheetDrawing[], environment: SheetEnvironment): CopiedDrawings {
  const geometry = geometryOf(workbook, workbook.sheets[index]!, environment.fonts), context = cellsFor(workbook, index, geometry, environment);
  const by = drawingEnvironment(workbook, environment), media: Record<string, Media> = { ...workbook.media };
  const hrefOf = (id: string): string | undefined => { const file = entryOf(media, id); return file && `data:${file.type};base64,${toBase64(file.data)}`; };

  // What only a sheet can show, or only the program that made it, is a picture elsewhere.
  function painted(placed: PlacedDrawing): { readonly svg: string; readonly width: number; readonly height: number } | undefined {
    const scene = paintDrawings(workbook, index, [placed], geometry, environment), { x, y, width, height } = sceneBounds(scene);
    if (!scene.length || !(width > 0 && height > 0)) return undefined;
    return { svg: toSvg({ width, height, scene: [{ type: 'group', items: scene, transform: [1, 0, 0, 1, -x, -y] }] }, { href: hrefOf, fonts: environment.fonts }), width, height };
  }
  function alone(drawing: Drawing): Drawing {
    if (drawing.type === 'chart') return { ...drawing, chart: withCells(drawing.chart, context) };
    if (drawing.type === 'group') return { ...drawing, children: drawing.children.map(alone) };
    return drawing.type === 'shape' && drawing.text ? sized(drawing) : drawing;
  }
  function elsewhere(placed: PlacedDrawing): Drawing[] {
    const { item: { drawing, slicer, image }, frame } = placed, { hidden: _, ...shown } = withCellTexts(drawing, context, []);
    if (image) return [{ type: 'picture', id: drawing.id, frame, image }];
    if (!slicer) return [{ ...alone(shown), frame }];
    const picture = painted(placed), id = `slicer-${drawing.id}.svg`;
    if (!picture) return [];
    media[id] = { type: 'image/svg+xml', data: new TextEncoder().encode(picture.svg) };
    return [{ type: 'picture', id: drawing.id, frame, image: { type: 'image', media: id } }];
  }

  // A text is one there too, to be edited. Letters on a shape belong to it: without it white ones would not be seen.
  function nodesOf(placed: PlacedDrawing, drawing: Drawing): XmlNode[] {
    if (isTextAlone(drawing, by)) return textNodes(drawing.text, looksOf(drawing));
    const file = drawing.type === 'picture' && !drawing.image.crop && !drawing.frame?.rotation ? drawing.image.media : undefined, isSeen = file !== undefined && SEEN.test(entryOf(media, file)?.type ?? '');
    const { frame } = placed, picture = isSeen ? { src: hrefOf(file)!, ...frame } : painted(placed);
    if (!picture) return [];
    const src = 'svg' in picture ? `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(picture.svg))}` : picture.src;
    return [html('p', null, html('img', { src, alt: drawing.description ?? '', width: Math.round(picture.width / PIXEL), height: Math.round(picture.height / PIXEL) }))];
  }
  function looksOf(shape: Shape): TextLooks {
    const styles = [FORMAT_TEXTS, asListStyle(resolveLook(shape, by).text), shape.listStyle];
    return {
      paragraph: ({ props }) => cascadeParagraph(styles, props.level ?? 0, props), character: ({ props: { level = 0 } }, own) => mergeCharacter(cascadeCharacter(styles, level), own),
      theme: workbook.theme, colors: by.colors ?? {},
    };
  }

  const all = items.map((item): PlacedDrawing => ({ item, frame: frameOfDrawing(item, geometry) })), drawings = all.map(elsewhere);
  const page = html('html', null, html('head', null, html('meta', { charset: 'utf-8' })), html('body', null, all.flatMap((placed, i) => drawings[i]!.flatMap((drawing) => nodesOf(placed, drawing)))));
  const clip = clipOf(drawings.flat(), media), text = clip.drawings.flatMap(textsOf).join('\n');
  return { clip, clipboard: withDrawings({ 'text/html': `<!DOCTYPE html>${writeHtml(page)}`, ...(text && { 'text/plain': text }) }, clip) };
}

// How large letters are if nothing says so is not the same elsewhere.
const sized = ({ listStyle, ...shape }: Shape): Shape => ({
  ...shape, listStyle: { levels: [], ...listStyle, base: { ...listStyle?.base, character: { size: FORMAT_TEXTS.base!.character!.size!, ...listStyle?.base?.character } } },
});

// A text box, or letters without a shape around them, and nothing dark behind them.
const isTextAlone = (drawing: Drawing, by: ReturnType<typeof drawingEnvironment>): drawing is Shape & Required<Pick<Shape, 'text'>> => {
  if (drawing.type !== 'shape' || !drawing.text || !plainText(drawing.text).trim()) return false;
  const { fill: { value: fill, environment } = {}, line } = resolveLook(drawing, by), outline = line?.value.fill?.type ?? 'none';
  const isLight = !fill || fill.type === 'none' || (fill.type === 'solid' && luminance(resolveColor(fill.color, environment?.colors)) > 0.7);
  return isLight && (drawing.textBox === true || outline === 'none');
};

function textsOf(drawing: Drawing): string[] {
  if (drawing.type === 'group') return drawing.children.flatMap(textsOf);
  const text = drawing.type === 'shape' && drawing.text ? plainText(drawing.text).replace(/\n$/, '').replaceAll('\v', '\n') : '';
  return text ? [text] : [];
}
