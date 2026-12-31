// An Excel web archive shows a preview in a span or table and, in a conditional comment, the corresponding
// VML. Since Office 2007 that in turn can contain the original DrawingML and its spreadsheet anchor.
import { fromBase64 } from '../../core/base64.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { MediaReader } from '../../core/drawing/ooxml/context.ts';
import type { HtmlPage } from '../../core/html/page.ts';
import { sniff } from '../../core/image/sniff.ts';
import { ArtPictures } from '../../core/ole/art/blips.ts';
import { openMetro, readMetro } from '../../core/ole/art/metro.ts';
import { VmlReader } from '../../core/ole/vml/read.ts';
import { number, pair } from '../../core/ole/vml/values.ts';
import { Package } from '../../core/package/opc.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { emu, fromEmu, pixels } from '../../core/units.ts';
import { type Grid, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { axisOf } from '../layout/axis.ts';
import type { CellPoint, SheetDrawing } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { columnPixels, USUAL_COLUMN } from '../widths.ts';
import { readSheetDrawings } from '../xlsx/drawings.ts';

export class WorkbookArt extends ArtPictures {
  sheet(page: HtmlPage): SheetArt { return new SheetArt(page, this); }
}

const NO_CONTROLS = new Map<string, string>();

export class SheetArt {
  readonly #page: HtmlPage;
  readonly #pictures: ArtPictures;
  readonly #covered = new Set<string>();
  readonly #legacy = new Set<Drawing>();
  readonly #vml: VmlReader;

  constructor(page: HtmlPage, pictures: ArtPictures) {
    this.#page = page;
    this.#pictures = pictures;
    const file = new Package();
    this.#vml = new VmlReader({ package: file, source: '/sheet.htm', media: new MediaReader(file) });
  }

  replaces(element: XmlElement): boolean {
    const ids = element.attributes['v:shapes'];
    return !!ids && ids.split(/\s+/).some((id) => this.#covered.has(id));
  }

  read(element: XmlElement): ((cell: string) => SheetDrawing) | undefined {
    const id = element.attributes.id, client = child(element, 'x:clientdata');
    if (client?.attributes.objecttype?.toLowerCase() === 'note') return undefined;
    const data = element.attributes['o:gfxdata'];
    if (data) {
      try {
        const part = openMetro(fromBase64(data), this.#pictures);
        const [one] = part ? readSheetDrawings(part.root, part.context, NO_CONTROLS) : [];
        if (one) {
          if (id) this.#covered.add(id);
          return () => one;
        }
      } catch { /* Keep the VML or preview when the embedded copy is damaged. */ }
    }
    const [old] = this.#vml.read(xml('xml', null, element));
    if (!old) return undefined;
    const drawing = this.#complete(old.drawing, element);
    if (!drawing?.frame || (!drawing.frame.width && !drawing.frame.height)) return undefined;
    if (id) this.#covered.add(id);
    const { width, height } = drawing.frame, { x: dx, y: dy } = old;
    this.#legacy.add(drawing);
    return (cell) => ({ drawing, anchor: { from: { cell, dx, dy }, width, height }, move: 'oneCell' });
  }

  // Several drawings can hang from the same td, with offsets crossing one or more cells.
  // Excel clamps offsets to the size of the starting cell. Find the cell that actually holds each corner.
  place(drawings: SheetDrawing[], grid: Grid): void {
    if (!this.#legacy.size) return;
    const size = (width = USUAL_COLUMN) => pixels(columnPixels(width, 7));
    const columns = axisOf(MAX_COLUMNS, size(), [...grid.columns()].map(
      ([at, count, { hidden, width }]) => [at, count, hidden ? 0 : size(width)] as const,
    ));
    const rows = axisOf(MAX_ROWS, 15, [...grid.rows()].map(
      ([at, count, { hidden, height }]) => [at, count, hidden ? 0 : height ?? 15] as const,
    ));
    const at = (x: number, y: number): CellPoint => {
      const col = columns.at(x), row = rows.at(y);
      return { cell: cellName(row, col), dx: emu(fromEmu(x - columns.start(col))), dy: emu(fromEmu(y - rows.start(row))) };
    };
    drawings.forEach(({ anchor, drawing }, i) => {
      if (!this.#legacy.has(drawing) || !('from' in anchor && 'width' in anchor)) return;
      const { row, column } = parseCell(anchor.from.cell)!;
      const x = columns.start(column) + anchor.from.dx, y = rows.start(row) + anchor.from.dy;
      drawings[i] = drawing.type === 'group'
        ? { drawing, anchor: { from: at(x, y), to: at(x + anchor.width, y + anchor.height) } }
        : { drawing, anchor: { ...anchor, from: at(x, y) }, move: 'oneCell' };
    });
  }

  // A group carries the coordinate system. Each member may have its own DrawingML with the original
  // geometry and text, or a reference to a picture in the web archive.
  #complete(old: Drawing, element: XmlElement): Drawing | undefined {
    if (old.type === 'group') {
      const parts = new Map<string, XmlElement>();
      for (const part of elements(element)) {
        const id = part.attributes['o:spid'] ?? part.attributes.id;
        if (id) parts.set(id, part);
      }
      const children: Drawing[] = [], originals: Drawing[] = [];
      for (const entry of old.children) {
        const part = parts.get(entry.id), data = part?.attributes['o:gfxdata'];
        const original = data ? readMetro(fromBase64(data), this.#pictures) : undefined;
        if (original?.frame) originals.push(original);
        const drawing = original && entry.frame ? { ...original, frame: entry.frame } : part ? this.#complete(entry, part) : entry;
        if (!drawing) return undefined; // let the preview stand in for the whole group
        children.push(drawing);
      }
      if (!children.length) return undefined;
      if (originals.length === children.length) {
        // Excel uses hundreds of EMUs for the group's inner box. Only the outside dimensions in
        // the HTML style move and scale. The children's unrounded frames stay in that inner box.
        const points = (value: string | undefined) => emu((number(value) ?? 0) * 100);
        const [x = 0, y = 0] = pair(element.attributes.coordorigin, points), [width, height] = pair(element.attributes.coordsize, points);
        if (width && height) return { ...old, inner: { x, y, width, height }, children: originals };
      }
      return { ...old, children };
    }
    const src = child(element, 'v:imagedata')?.attributes.src ?? element.attributes.src;
    if (!src && old.type !== 'picture') return old;
    const resource = src && this.#page.resource(src);
    if (!resource) return undefined;
    const medium = this.#pictures.put({ type: sniff(resource.data)?.type ?? resource.type, data: resource.data });
    return { ...old, type: 'picture', image: { type: 'image', media: medium } };
  }
}
