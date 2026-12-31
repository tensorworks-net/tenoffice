// New shapes. They stand by themselves, without a master. Their outlines are the same as those of all other applications here,
// by the names that DrawingML has for them, 'flowChartDecision' or 'cloud', as rows of a geometry that grows with the shape.
import { entryOf } from '../../core/entries.ts';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import { resolveGeometry } from '../../core/drawing/geometry/shape.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { union } from '../../core/paint/bounds.ts';
import type { PathData, Rect } from '../../core/paint/scene.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import { cells, CONNECTOR_STYLE, NORMAL_STYLE, TEXT_STYLE } from '../blank.ts';
import type { Cell, Cells, Row, Section, VisioShape } from '../model.ts';
import type { PageSize } from '../resolve/pages.ts';
import { plain, rounded } from './context.ts';
import type { EndPlace } from './glue.ts';
import type { ShapeLook } from './look.ts';

export interface NewShape {
  readonly outline?: string;               // default 'rect'. Beyond the plainest it takes the `presets` of core/drawing/geometry/presets.ts
  readonly path?: PathData;                // instead: one of its own, in points from its top left. What is not closed has no fill
  readonly x: number;                      // in points on the page
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly text?: string | RichText;
  readonly fits?: 'text' | 'height';       // it is always as large as its text, or as high as that takes, and grows from its top left
  readonly name?: string;
  readonly look?: ShapeLook;
  readonly letters?: CharacterProps;       // of its text, also as long as it has none
}
export interface NewLine {
  readonly from: EndPlace;                 // a shape, or a place on the page
  readonly to: EndPlace;
  readonly text?: string | RichText;
  readonly name?: string;
  readonly look?: ShapeLook;
  readonly route?: 'corners' | 'straight' | 'curved'; // it finds its way around shapes. Absent: just a line
}

const of = (part: string, by: number, size = 0): Cell => ({ value: rounded(size * by), formula: `${part}*${rounded(by)}` });
const POLYGONS: Readonly<Record<string, readonly (readonly [x: number, y: number])[]>> = { // from the top left
  rect: [[0, 1], [1, 1], [1, 0], [0, 0]], diamond: [[0.5, 1], [1, 0.5], [0.5, 0], [0, 0.5]], triangle: [[0, 1], [1, 1], [0.5, 0]],
};
const SIDES: readonly (readonly [x: number, y: number])[] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
const FLAGS = 'NoLine NoShow NoSnap NoQuickDrag';
const flags = (noFill: boolean, noLine = false) => cells({ NoFill: noFill ? 1 : 0, ...Object.fromEntries(FLAGS.split(' ').map((name) => [name, name === 'NoLine' && noLine ? 1 : 0])) });
const section = (rows: readonly Row[], noFill = false, noLine = false): Section => ({ cells: flags(noFill, noLine), rows: Object.fromEntries(rows.map((row, i) => [String(i + 1), row])) });

// A path in points as rows, by fractions of the size.
function rowsOf(path: PathData, width: number, height: number): Row[] {
  const rows: Row[] = [], at = (x: number, y: number, [across, up]: readonly [string, string] = ['X', 'Y']): Record<string, Cell> => ({ [across]: { value: rounded(width ? x / width : 0) }, [up]: { value: rounded(height ? 1 - y / height : 0) } });
  let start: readonly [number, number] = [0, 0];
  for (const command of path) {
    switch (command[0]) {
      case 'M': rows.push({ type: 'RelMoveTo', cells: at(command[1], command[2]) }); start = [command[1], command[2]]; break;
      case 'L': rows.push({ type: 'RelLineTo', cells: at(command[1], command[2]) }); break;
      case 'Q': rows.push({ type: 'RelQuadBezTo', cells: { ...at(command[3], command[4]), ...at(command[1], command[2], ['A', 'B']) } }); break;
      case 'C': rows.push({ type: 'RelCubBezTo', cells: { ...at(command[5], command[6]), ...at(command[1], command[2], ['A', 'B']), ...at(command[3], command[4], ['C', 'D']) } }); break;
      default: rows.push({ type: 'RelLineTo', cells: at(...start) });
    }
  }
  return rows;
}

interface Outline { readonly sections: Readonly<Record<string, Section>>; readonly sites: readonly (readonly [x: number, y: number])[]; readonly text?: Rect; readonly rounding?: number }

// A MoveTo inside a Visio fill draws a straight edge to the next part.
// Keep independent contours of an imported path in separate sections.
function sectionsOf(path: PathData, width: number, height: number, fill?: boolean, stroke = true): Section[] {
  const sections: Section[] = [];
  for (let from = 0; from < path.length;) {
    let end = from + 1;
    while (end < path.length && path[end]![0] !== 'M') end++;
    const part = from || end < path.length ? path.slice(from, end) : path;
    sections.push(section(rowsOf(part, width, height), !(fill ?? part.some(([kind]) => kind === 'Z')), !stroke));
    from = end;
  }
  return sections;
}

const numbered = (parts: readonly Section[]): Record<string, Section> => Object.fromEntries(parts.map((part, i) => [`Geometry${i + 1}`, part]));

function outlineOf(name: string, width: number, height: number, presets?: Presets): Outline {
  const wide = width / 72, high = height / 72;
  const points = entryOf(POLYGONS, name === 'roundRect' ? 'rect' : name);
  if (points) {
    const rows = [...points, points[0]!].map(([x, y], i): Row => ({ type: i ? 'RelLineTo' : 'RelMoveTo', cells: { X: { value: x }, Y: { value: 1 - y } } }));
    return { sections: { Geometry1: section(rows) }, sites: SIDES, ...(name === 'roundRect' && { rounding: Math.min(width, height) / 6 }) };
  }
  if (name === 'ellipse') {
    const row: Row = { type: 'Ellipse', cells: { X: of('Width', 0.5, wide), Y: of('Height', 0.5, high), A: of('Width', 1, wide), B: of('Height', 0.5, high), C: of('Width', 0.5, wide), D: of('Height', 1, high) } };
    return { sections: { Geometry1: section([row]) }, sites: SIDES, text: { x: 0.1464 * width, y: 0.1464 * height, width: 0.7071 * width, height: 0.7071 * height } };
  }
  if (!presets) throw new RangeError(`The outline ${name} takes the presets`);
  const { paths, sites, textRect } = resolveGeometry({ preset: name }, width, height, presets);
  return {
    sections: numbered(paths.flatMap(({ path, fill, stroke }) => sectionsOf(path, width, height, fill !== 'none', stroke))),
    sites: sites.map(({ x, y }) => [x / width, y / height] as const), text: textRect,
  };
}

// What a hand has drawn: lines only hold on to it as a whole.
const drawnBy = (path: PathData, width: number, height: number): Outline => ({ sections: numbered(sectionsOf(path, width, height)), sites: [] });

export const textFrom = (text: string | RichText): RichText => (typeof text === 'string' ? richText(text.replace(/\r\n?/g, '\n')) : text);
const styled = (style: string): Pick<VisioShape, 'lineStyle' | 'fillStyle' | 'textStyle'> => ({ lineStyle: style, fillStyle: style, textStyle: style });
const PLACE = cells({ PinX: 0, PinY: 0, Width: 0, Height: 0 });
const inner = (width = 0, height = 0): Cells => ({ LocPinX: of('Width', 0.5, width), LocPinY: of('Height', 0.5, height), Angle: { value: 0 }, FlipX: { value: 0 }, FlipY: { value: 0 }, ResizeMode: { value: 0 } });

const fittingCells = (fits: 'text' | 'height', wide: number, high: number): Cells => ({
  ...(fits === 'text' && { Width: { value: rounded(wide), formula: 'TEXTWIDTH(TheText)' } }), Height: { value: rounded(high), formula: 'TEXTHEIGHT(TheText,Width)' }, LocPinX: of('Width', 0), LocPinY: of('Height', 1, high),
});

// It stands nowhere yet: `setFrame` puts it into its place.
// `styleOf` gives the drawing's own number of a style that is known here by that of a new drawing.
export function newShape(id: string, { outline = 'rect', path, width, height, text, fits, name }: NewShape, styleOf: (id: string) => string, presets?: Presets): VisioShape {
  const isText = outline === 'text', { sections, sites, text: box, rounding } = path ? drawnBy(path, width, height) : outlineOf(isText ? 'rect' : outline, width, height, presets), inches = (points: number): number => rounded(points / 72), wide = width / 72, high = height / 72;
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01, isAll = !box || (near(box.x, 0) && near(box.y, 0) && near(box.width, width) && near(box.height, height));
  return {
    id, type: 'shape', ...(name !== undefined && { name }), ...styled(styleOf(isText ? TEXT_STYLE : NORMAL_STYLE)),
    cells: {
      ...PLACE, ...inner(wide, high), Width: { value: inches(width) }, Height: { value: inches(height) }, ...(fits && fittingCells(fits, wide, high)), ...(rounding && { Rounding: { value: inches(rounding) } }),
      ...(!isAll && box && {
        TxtPinX: of('Width', (box.x + box.width / 2) / width, wide), TxtPinY: of('Height', 1 - (box.y + box.height / 2) / height, high), TxtWidth: of('Width', box.width / width, wide), TxtHeight: of('Height', box.height / height, high),
        TxtLocPinX: of('TxtWidth', 0.5, box.width / 72), TxtLocPinY: of('TxtHeight', 0.5, box.height / 72), TxtAngle: { value: 0 },
      }),
    },
    sections: { ...sections, Connection: { rows: Object.fromEntries(sites.map(([x, y], i) => [String(i), { type: 'Connection', cells: { X: of('Width', x, wide), Y: of('Height', 1 - y, high), DirX: { value: 0 }, DirY: { value: 0 }, Type: { value: 0 }, AutoGen: { value: 0 } } }])) } },
    ...(text !== undefined && text !== '' && { text: textFrom(text) }),
  };
}

export interface Contour {
  readonly path: PathData;                 // on the page, in points
  readonly filled: boolean;
  readonly lined: boolean;
  readonly ellipse?: boolean;              // a whole ellipse with its two radii
}

// Operations make a shape without connection points. Its independent
// outlines may be open, closed, or closed but deliberately not filled.
export function outlinedShape(id: string, contours: readonly Contour[], page: PageSize, styleOf: (id: string) => string): VisioShape {
  const { x, y, width, height } = contours.map(({ path }) => outlineBounds(path)).reduce(union);
  const wide = width / page.scale, high = height / page.scale;
  const parts = contours.flatMap(({ path, lined, filled, ellipse }) => {
    const local = transformPath(path, [1, 0, 0, 1, -x, -y]);
    // An Ellipse row gives the centre and two points a quarter turn
    // apart. Keep those radii when the original ellipse was turned.
    if (ellipse && width && height) {
      const [a, b, c] = local;
      if (a?.[0] === 'M' && b?.[0] === 'C' && c?.[0] === 'C') {
        const across = (p: number) => of('Width', p / width, wide), up = (p: number) => of('Height', 1 - p / height, high);
        return [section([{ type: 'Ellipse', cells: {
          X: across((a[1] + c[5]) / 2), Y: up((a[2] + c[6]) / 2), A: across(a[1]), B: up(a[2]), C: across(b[5]), D: up(b[6]),
        } }], !filled, !lined)];
      }
    }
    return sectionsOf(local, width, height, filled, lined);
  });
  return {
    id, type: 'shape', ...styled(styleOf(NORMAL_STYLE)), sections: numbered(parts),
    cells: {
      ...inner(wide, high), Width: plain(wide), Height: plain(high),
      PinX: plain((x + width / 2) / page.scale), PinY: plain((page.height - y - height / 2) / page.scale),
    },
  };
}

const guarded = (formula: string): Cell => ({ value: 0, formula: `GUARD(${formula})` });

export function newLine(id: string, { text, name, route }: NewLine, styleOf: (id: string) => string): VisioShape {
  const ends = cells({ BeginX: 0, BeginY: 0, EndX: 0, EndY: 0 }), common = { id, type: 'shape' as const, ...(name !== undefined && { name }), ...(text !== undefined && text !== '' && { text: textFrom(text) }) };
  if (!route) {
    return {
      ...common, ...styled(styleOf(NORMAL_STYLE)), cells: {
        PinX: { value: 0, formula: '(BeginX+EndX)/2' }, PinY: { value: 0, formula: '(BeginY+EndY)/2' }, Width: { value: 0, formula: 'SQRT((EndX-BeginX)^2+(EndY-BeginY)^2)' }, Height: { value: 0 }, ...inner(),
        Angle: { value: 0, unit: 'DEG', formula: 'ATAN2(EndY-BeginY,EndX-BeginX)' }, ...ends, FillPattern: { value: 0 }, QuickStyleType: { value: 3 },
      },
      sections: { Geometry1: section([{ type: 'MoveTo', cells: { X: of('Width', 0), Y: of('Height', 0) } }, { type: 'LineTo', cells: { X: of('Width', 1), Y: of('Height', 0) } }], true) },
    };
  }
  return {
    ...common, ...styled(styleOf(CONNECTOR_STYLE)), name: name ?? `Dynamic connector.${id}`, cells: {
      PinX: guarded('(BeginX+EndX)/2'), PinY: guarded('(BeginY+EndY)/2'), Width: guarded('EndX-BeginX'), Height: guarded('EndY-BeginY'), LocPinX: guarded('Width*0.5'), LocPinY: guarded('Height*0.5'),
      Angle: guarded('0DA'), FlipX: guarded('FALSE'), FlipY: guarded('FALSE'), ResizeMode: { value: 0 }, ...ends,
      TxtPinX: { value: 0, formula: 'SETATREF(Controls.TextPosition)' }, TxtPinY: { value: 0, formula: 'SETATREF(Controls.TextPosition.Y)' }, TxtWidth: { value: 1, formula: 'MAX(TEXTWIDTH(TheText),5*Char.Size)' },
      TxtHeight: { value: 0.25, formula: 'TEXTHEIGHT(TheText,TxtWidth)' }, TxtLocPinX: of('TxtWidth', 0.5), TxtLocPinY: of('TxtHeight', 0.5), TxtAngle: { value: 0 },
      ...cells({ LockHeight: 1, LockCalcWH: 1, NoAlignBox: 1, DynFeedback: 2, GlueType: 2, ObjType: 2, NoLiveDynamics: 1, ShapeSplittable: 1, ConFixedCode: 0, ShapeRouteStyle: route === 'straight' ? 2 : 1, ConLineRouteExt: route === 'curved' ? 2 : 1 }),
    },
    sections: {
      Control: { rows: { TextPosition: { cells: { X: { value: 0 }, Y: { value: 0 }, XDyn: { value: 0, formula: 'Controls.TextPosition' }, YDyn: { value: 0, formula: 'Controls.TextPosition.Y' }, XCon: { value: 5, formula: 'IF(OR(STRSAME(SHAPETEXT(TheText),""),HideText),5,0)' }, YCon: { value: 0 }, CanGlue: { value: 0 }, Prompt: { value: 'Reposition Text' } } } } },
      Geometry1: section([{ type: 'MoveTo', cells: cells({ X: 0, Y: 0 }) }, { type: 'LineTo', cells: cells({ X: 0, Y: 0 }) }], true),
    },
  };
}
