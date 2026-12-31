// Where drawings are on a sheet (xdr:wsDr). What they are is DrawingML, which core/drawing/ooxml reads and writes.
import type { Drawing } from '../../core/drawing/model.ts';
import type { ReadContext, WriteContext } from '../../core/drawing/ooxml/context.ts';
import { readDrawings, writeDrawing } from '../../core/drawing/ooxml/drawing.ts';
import { attribute, child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { emu, fromEmu } from '../../core/units.ts';
import type { CellPoint, SheetAnchor, SheetDrawing } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { isYes } from './fields.ts';
import { asNeeded, drawingOf, type SheetSlicers } from './slicers-write.ts';
import { withoutSlicers } from './slicers.ts';

// Excel puts this workbook before the name of a macro, unless the name of a module is there: '[0]!Refresh', 'Module1.Refresh'.
export const macroName = (reference: string | undefined): string | undefined => reference?.replace(/^\[0\]!/, '');
export const macroReference = (name: string): string => (/[.!]/.test(name) ? name : `[0]!${name}`);

const ANCHORS: ReadonlySet<string> = new Set(['xdr:twoCellAnchor', 'xdr:oneCellAnchor', 'xdr:absoluteAnchor']);

// `controls` has the settings of form controls by the number of the shape.
export function readSheetDrawings(root: XmlElement, context: ReadContext, controls: ReadonlyMap<string, string>, noteShapes?: ReadonlySet<string>): SheetDrawing[] {
  return [...elements(root)].flatMap((element) => {
    if (element.name !== 'mc:AlternateContent') return ANCHORS.has(element.name) ? readAnchored(element, context, controls) : [];
    // Something that not all programs know; form controls are in a choice of their own.
    const hasVml = attribute(child(element, 'mc:Choice'), 'Requires') === 'v';
    for (const choice of elements(element)) {
      const found = [...elements(choice)]
        .filter(({ name }) => ANCHORS.has(name))
        // Excel Strict includes a text box as a fallback for each note already read from VML.
        .filter((anchor) => !hasVml || choice.name !== 'mc:Fallback' ||
          !noteShapes?.has(attribute(child(anchor, 'xdr:sp', 'xdr:nvSpPr', 'xdr:cNvPr'), 'id') ?? ''))
        .flatMap((anchor) => readAnchored(anchor, context, controls));
      if (found.length) return found;
    }
    return [];
  });
}

// In an xlsb, Excel puts a frame with nothing in it where a control is, which is in the old drawing.
const STANDS_IN = 'http://schemas.microsoft.com/office/drawing/2010/compatibility';

function readAnchored(element: XmlElement, context: ReadContext, controls: ReadonlyMap<string, string>): SheetDrawing[] {
  const data = child(element, 'xdr:clientData'),
    holder = [...elements(element)].find(
      ({ name }) => !['xdr:from', 'xdr:to', 'xdr:ext', 'xdr:pos', 'xdr:clientData'].includes(name),
    );
  if (attribute(child(holder, 'a:graphic', 'a:graphicData'), 'uri') === STANDS_IN) return [];
  const macro = macroName(attribute(holder, 'macro')), control = controls.get(controlled(holder) ?? '');
  // The macro is said here and not in the drawing, which would keep it as something unknown.
  const plain = macro
    ? {
        ...element,
        children: element.children.map((node) =>
          node === holder ? { ...holder!, attributes: { ...holder!.attributes, macro: '' } } : node,
        ),
      }
    : element;
  const editAs = attribute(element, 'editAs'), anchor = readAnchor(element);
  const placed = readDrawings(plain, context).flatMap((drawing): Pick<SheetDrawing, 'anchor' | 'drawing'>[] => {
    const { rest, slicers } = withoutSlicers(drawing);
    return [...(rest ? [{ anchor, drawing: withFrame(rest) }] : []), ...slicers];
  });
  return placed.map((one) => ({
    ...one,
    ...((editAs === 'oneCell' || editAs === 'absolute') && { move: editAs }),
    ...(attribute(data, 'fPrintsWithSheet') !== undefined && !isYes(attribute(data, 'fPrintsWithSheet')) && { printed: false }),
    ...(macro && { macro }), ...(control && { control }),
  }));
}

// Where it is, is said by the anchor. Excel writes all zeros for charts, and other programs for shapes, though they are turned.
function withFrame({ frame, ...drawing }: Drawing): Drawing {
  return frame && (frame.width || frame.height || frame.rotation || frame.flipH || frame.flipV)
    ? ({ ...drawing, frame: { ...frame, x: 0, y: 0 } } as Drawing)
    : (drawing as Drawing);
}

// The number that a control's shape has in the sheet and in its VML.
function controlled(shape: XmlElement | undefined): string | undefined {
  const [properties] = [...elements(shape)].flatMap((inner) => [...elements(inner, 'xdr:cNvPr')]);
  for (const extension of elements(child(properties, 'a:extLst'))) {
    const id = /(?<!\d)\d+$/.exec(attribute(child(extension, 'a14:compatExt'), 'spid') ?? '')?.[0];
    if (id) return id;
  }
  return undefined;
}

function readAnchor(element: XmlElement): SheetAnchor {
  // Treat a non-finite coordinate like an omitted one before turning a column number into letters.
  const coordinate = (text: string): number => {
    const value = Number(text);
    return Number.isFinite(value) ? value : 0;
  };
  const point = (name: string): CellPoint => {
    const number = (part: string): number => coordinate(textContent(child(element, name, part)));
    return {
      cell: cellName(Math.max(0, number('xdr:row')), Math.max(0, number('xdr:col'))),
      dx: emu(number('xdr:colOff')),
      dy: emu(number('xdr:rowOff')),
    };
  };
  const { x = '0', y = '0' } = child(element, 'xdr:pos')?.attributes ?? {},
    { cx = '0', cy = '0' } = child(element, 'xdr:ext')?.attributes ?? {};
  const size = { width: emu(coordinate(cx)), height: emu(coordinate(cy)) };
  if (element.name === 'xdr:absoluteAnchor') return { x: emu(coordinate(x)), y: emu(coordinate(y)), ...size };
  return element.name === 'xdr:oneCellAnchor'
    ? { from: point('xdr:from'), ...size }
    : { from: point('xdr:from'), to: point('xdr:to') };
}

export function writePoint(name: string, { cell, dx, dy }: CellPoint): XmlElement {
  const { row = 0, column = 0 } = parseCell(cell) ?? {},
    part = (inner: string, value: number): XmlElement => xml(`xdr:${inner}`, null, String(value));
  return xml(name, null, part('col', column), part('colOff', fromEmu(dx)), part('row', row), part('rowOff', fromEmu(dy)));
}

export const writeSheetDrawings = (drawings: readonly SheetDrawing[], context: WriteContext, slicers: SheetSlicers = new Map()): XmlElement =>
  xml(
    'xdr:wsDr', null,
    drawings.filter((one) => !one.slicer || slicers.has(one)).map((one) => {
      const { anchor, drawing, move, printed, macro, control } = one, slicer = slicers.get(one);
      const written = slicer ? asNeeded(writeDrawing(drawingOf(drawing, slicer), 'xdr', context), slicer) : writeDrawing(drawing, 'xdr', context),
        data = xml('xdr:clientData', printed === false ? { fPrintsWithSheet: false } : null);
      const holder =
        macro && written.name !== 'mc:AlternateContent' && written.name !== 'xdr:contentPart'
          ? { ...written, attributes: { ...written.attributes, macro: macroReference(macro) } }
          : written;
      const size = 'width' in anchor && xml('xdr:ext', { cx: fromEmu(anchor.width), cy: fromEmu(anchor.height) });
      const element =
        'to' in anchor
          ? xml(
              'xdr:twoCellAnchor',
              { editAs: move === 'twoCell' ? undefined : move },
              writePoint('xdr:from', anchor.from),
              writePoint('xdr:to', anchor.to),
              holder, data,
            )
          : 'from' in anchor
            ? xml('xdr:oneCellAnchor', null, writePoint('xdr:from', anchor.from), size, holder, data)
            : xml('xdr:absoluteAnchor', null, xml('xdr:pos', { x: fromEmu(anchor.x), y: fromEmu(anchor.y) }), size, holder, data);
      return control === undefined
        ? element
        : xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'a14' }, element), xml('mc:Fallback'));
    }),
  );

// ---- form controls ----

// The sheet's list of controls (x:controls): each with the number of its shape and the part that has its settings.
export function readControls(sheet: XmlElement, context: ReadContext): Map<string, string> {
  const result = new Map<string, string>();
  const visit = (element: XmlElement | undefined): void => {
    for (const inner of elements(element)) {
      const { shapeId, 'r:id': id } = inner.attributes,
        part = inner.name === 'x:control' && context.package.relationship(context.source, id)?.target;
      if (!part) { if (inner.name !== 'mc:Fallback') visit(inner); continue; }
      const root = context.package.type(part).endsWith('xml') ? context.package.xml(part) : undefined;
      if (shapeId && root) result.set(shapeId, serialize(root));
    }
  };
  visit(child(sheet, 'x:controls'));
  visit({ name: '', attributes: {}, children: [...elements(sheet, 'mc:AlternateContent')] });
  return result;
}
