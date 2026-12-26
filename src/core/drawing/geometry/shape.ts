// A geometry at a size: its outlines as paths, where its text goes, where connectors attach and what can be dragged. In
// points, in the shape's own box, which starts at 0, 0 and is not turned.
import type { AdjustHandle, AdjustRange, CustomGeometry, Geometry, GeometryPath } from '../model.ts';
import type { PathCommand, PathData, Rect } from '../../paint/scene.ts';
import { emu } from '../../units.ts';
import { arc } from './arc.ts';
import { Guides } from './guides.ts';
import { alternating } from './path.ts';
import { toCustom, type Presets } from './presets.ts';

const DEGREES = 60_000;

export interface ResolvedPath {
  readonly path: PathData;
  readonly fill: NonNullable<GeometryPath['fill']>;
  readonly stroke: boolean;
}

export interface ResolvedHandle {
  readonly x: number;
  readonly y: number;
  readonly handle: AdjustHandle;           // its limits are numbers
}

export interface ResolvedGeometry {
  readonly paths: readonly ResolvedPath[];
  readonly textRect: Rect;
  readonly sites: readonly { readonly x: number; readonly y: number; readonly angle: number }[]; // degrees
  readonly handles: readonly ResolvedHandle[];
  readonly values: ReadonlyMap<string, number>; // all guides and adjustments, lengths in EMU
}

const resolved = new WeakMap<CustomGeometry, ResolvedGeometry & { readonly width: number; readonly height: number }>();

export function resolveGeometry(geometry: Geometry | undefined, width: number, height: number, presets?: Presets): ResolvedGeometry {
  const custom = toCustom(geometry, presets);
  const known = resolved.get(custom);
  if (known && known.width === width && known.height === height) return known;
  const guides = new Guides(custom, width, height);
  const result = {
    width, height,
    paths: custom.paths.map((path) => ({ path: path.rule === 'evenodd' ? alternating(tracePath(path, guides, width, height)) : tracePath(path, guides, width, height), fill: path.fill ?? 'norm', stroke: path.stroke ?? true })),
    textRect: textRectOf(custom, guides, width, height),
    sites: (custom.sites ?? []).map((site) => ({ x: emu(guides.get(site.x)), y: emu(guides.get(site.y)), angle: guides.get(site.angle) / DEGREES })),
    handles: handlesOf(custom, guides),
    values: guides.values,
  };
  resolved.set(custom, result);
  return result;
}

// Only what is needed while something is being dragged.
export const resolveHandles = (geometry: Geometry, width: number, height: number, presets?: Presets): readonly ResolvedHandle[] => {
  const custom = toCustom(geometry, presets);
  return handlesOf(custom, new Guides(custom, width, height));
};

function handlesOf({ handles = [] }: CustomGeometry, guides: Guides): ResolvedHandle[] {
  const range = (value: AdjustRange | undefined): AdjustRange | undefined => value && {
    adjust: value.adjust, ...(value.min !== undefined && { min: guides.get(value.min) }), ...(value.max !== undefined && { max: guides.get(value.max) }),
  };
  return handles.map((handle) => ({
    x: emu(guides.get(handle.x)),
    y: emu(guides.get(handle.y)),
    handle: handle.type === 'xy'
      ? { ...handle, ...(handle.horizontal && { horizontal: range(handle.horizontal)! }), ...(handle.vertical && { vertical: range(handle.vertical)! }) }
      : { ...handle, ...(handle.radius && { radius: range(handle.radius)! }), ...(handle.angle && { angle: range(handle.angle)! }) },
  }));
}

function textRectOf({ textRect }: CustomGeometry, guides: Guides, width: number, height: number): Rect {
  if (!textRect) return { x: 0, y: 0, width, height };
  const [left, top, right, bottom] = [textRect.left, textRect.top, textRect.right, textRect.bottom].map((side) => emu(guides.get(side))) as [number, number, number, number];
  return { x: Math.min(left, right), y: Math.min(top, bottom), width: Math.abs(right - left), height: Math.abs(bottom - top) };
}

// ---- outlines ----

function tracePath(path: GeometryPath, guides: Guides, width: number, height: number): PathData {
  const scaleX = path.width ? width / path.width : emu(1), scaleY = path.height ? height / path.height : emu(1);
  const out: PathCommand[] = [];
  let x = 0, y = 0, startX = 0, startY = 0, open = false; // in the path's own coordinates
  const begin = (): void => {
    if (open) return;
    out.push(['M', x * scaleX, y * scaleY]);
    startX = x;
    startY = y;
    open = true;
  };
  for (const command of path.commands) {
    const at = (i: number): number => guides.get(command[i]!);
    switch (command[0]) {
      case 'moveTo':
        x = at(1);
        y = at(2);
        open = false;
        begin();
        break;
      case 'lineTo':
        begin();
        x = at(1);
        y = at(2);
        out.push(['L', x * scaleX, y * scaleY]);
        break;
      case 'quadTo':
        begin();
        x = at(3);
        y = at(4);
        out.push(['Q', at(1) * scaleX, at(2) * scaleY, x * scaleX, y * scaleY]);
        break;
      case 'cubicTo':
        begin();
        x = at(5);
        y = at(6);
        out.push(['C', at(1) * scaleX, at(2) * scaleY, at(3) * scaleX, at(4) * scaleY, x * scaleX, y * scaleY]);
        break;
      case 'arcTo':
        begin();
        for (const [x1, y1, x2, y2, x3, y3] of arc(x, y, at(1), at(2), at(3) / DEGREES, Math.min(360, Math.max(-360, at(4) / DEGREES)))) { // never more than once around
          out.push(['C', x1 * scaleX, y1 * scaleY, x2 * scaleX, y2 * scaleY, x3 * scaleX, y3 * scaleY]);
          x = x3;
          y = y3;
        }
        break;
      case 'close':
        if (!open) break;
        out.push(['Z']);
        x = startX;
        y = startY;
        open = false;
    }
  }
  return out;
}
