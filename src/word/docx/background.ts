// The background of the pages. w:background has its color; what is more than a color is a VML fill in it.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { relateMedia, relateUrl } from '../../core/drawing/ooxml/context.ts';
import { patternBitmap } from '../../core/ole/art/patterns.ts';
import { VmlReader } from '../../core/ole/vml/index.ts';
import { child, xml, type XmlElement } from '../../core/package/xml.ts';
import { omit } from '../../core/text/edit/pieces.ts';
import type { WordDocument } from '../model.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { lineColor, readColor } from './values.ts';

type Background = Pick<WordDocument, 'background' | 'backgroundFill'>;

export function readBackground(element: XmlElement | undefined, context: ReadContext): Background {
  if (!element) return {};
  const color = readColor({ ...element, attributes: { ...element.attributes, 'w:val': element.attributes['w:color'] ?? '' } }), fill = readVml(child(element, 'v:background'), context);
  return { ...(color && { background: color }), ...(fill && fill.type !== 'solid' && fill.type !== 'none' && { backgroundFill: fill }) };
}

function readVml(element: XmlElement | undefined, context: ReadContext): Fill | undefined {
  const [found] = element ? new VmlReader(context).read({ name: 'w:pict', attributes: {}, children: [{ ...element, name: 'v:rect' }] }) : [];
  return found?.drawing.type === 'shape' ? found.drawing.fill && omit(found.drawing.fill, 'rotateWithShape') : undefined; // pages are not turned
}

export function writeBackground({ background, backgroundFill: fill }: Background, context: WriteContext): XmlElement | undefined {
  if (!background && !fill) return undefined;
  const { 'w:color': _, ...theme } = background ? lineColor(background, context) : {};
  const color = background && context.rgb(background), vml = fill && writeVml(fill, context);
  return xml('w:background', { 'w:color': color, ...theme }, vml && xml('v:background', { id: '_x0000_s1025', 'o:bwmode': 'white', fillcolor: vml.color ?? (color && `#${color}`), 'o:targetscreensize': '1024,768' }, vml.fill));
}

const hex = (color: Color): string => `#${toHex(resolveColor(color))}`;

function writeVml(fill: Fill, context: WriteContext): { readonly color?: string; readonly fill: XmlElement } | undefined {
  if (fill.type === 'image') {
    const id = relateMedia(fill.media, context) ?? relateUrl(fill.url, context);
    return id === undefined ? undefined : { fill: xml('v:fill', { 'r:id': id, 'o:title': '', recolor: 't', type: fill.tile ? 'tile' : 'frame' }) };
  }
  if (fill.type === 'pattern') {
    const part = `/word/media/${fill.preset}.bmp`;
    context.package.set(part, 'image/bmp', patternBitmap(fill.preset));
    return { color: hex(fill.foreground), fill: xml('v:fill', { 'r:id': context.package.relate(context.source, 'image', part), 'o:title': fill.preset, color2: hex(fill.background), type: 'pattern' }) };
  }
  if (fill.type !== 'gradient' || !fill.stops.length) return undefined;
  const { stops, angle = 0, scaled, path, focus } = fill, turned = (450 - angle) % 360, last = stops.at(-1)!;
  // The focus is where the last color is reached: at the end, for here the stops are written out as they are.
  const common = { color2: hex(last.color), focus: '100%', colors: stops.length > 2 ? stops.map(({ at, color }) => `${Math.round(at * 65_536)}f ${hex(color)}`).join(';') : undefined };
  const { left = 0, top = 0, right = 0, bottom = 0 } = focus ?? {};
  return {
    color: hex(stops[0]!.color),
    fill: path
      ? xml('v:fill', { ...common, focusposition: `${left},${top}`, focussize: `${1 - left - right},${1 - top - bottom}`, type: 'gradientRadial' }, path === 'rect' && xml('o:fill', { 'v:ext': 'view', type: 'gradientCenter' }))
      : xml('v:fill', { ...common, angle: turned || undefined, type: 'gradient' }, !scaled && xml('o:fill', { 'v:ext': 'view', type: 'gradientUnscaled' })),
  };
}
