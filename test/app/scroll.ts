// A sheet that is scrolled, as an application would have it (examples/together/view/sheets.ts), without what writing in it takes:
// for test/scroll.browser.ts, which measures it.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT as SCALE, showPage } from '@tensorworks-net/tenoffice/core/paint';
import { read, type SheetView, type Workbook } from '@tensorworks-net/tenoffice/sheets';
import { extentOf, geometryOf, loadPainters, paintWindow, prepare, scrollAt, SheetTiles, windowOf, type SheetEnvironment } from '@tensorworks-net/tenoffice/sheets/layout';

const now = (): number => performance.now(), nextFrame = (): Promise<number> => new Promise(requestAnimationFrame);
export interface Frame { readonly script: number; readonly whole: number }
export interface Opened { readonly read: number; readonly prepare: number; readonly first: number; readonly rows: number; readonly columns: number }

export class Scrolled {
  readonly #view = document.body.appendChild(document.createElement('div'));
  readonly #all = this.#view.appendChild(document.createElement('div'));
  readonly #canvas = this.#all.appendChild(document.createElement('canvas'));
  readonly #fonts = canvasFonts();
  readonly #tiles = new SheetTiles();
  #workbook!: Workbook;
  #environment!: SheetEnvironment;
  #index = 0;
  zoom = 1;

  // The sheet that was open, or that with the most cells. `view` is laid over what the file says.
  async open(data: Uint8Array, { zoom = 1, sheet, view }: { zoom?: number; sheet?: number; view?: Partial<SheetView> } = {}): Promise<Opened> {
    const start = now(), given = await read(data), wasRead = now();
    const size = ({ grid: { used }, state }: Workbook['sheets'][number]): number => (used && (state ?? 'visible') === 'visible' ? (used.bottom + 1) * (used.right + 1) : 0);
    this.#index = sheet ?? given.sheets.reduce((best, one, i) => (size(one) > size(given.sheets[best]!) ? i : best), 0);
    this.#workbook = view ? { ...given, sheets: given.sheets.map((one, i) => (i === this.#index ? { ...one, view: { ...one.view, ...view } } : one)) } : given;
    this.#environment = await prepare(this.#workbook, { fonts: this.#fonts, ...await loadPainters(this.#workbook) });
    this.zoom = zoom;
    const prepared = now();
    this.draw();
    await nextFrame();
    await nextFrame();
    const { used } = this.#workbook.sheets[this.#index]!.grid;
    return { read: wasRead - start, prepare: prepared - wasRead, first: now() - prepared, rows: (used?.bottom ?? 0) + 1, columns: (used?.right ?? 0) + 1 };
  }

  draw(): void {
    const { zoom } = this, workbook = this.#workbook, sheet = workbook.sheets[this.#index]!, view = this.#view, fonts = this.#fonts;
    const scroll = scrollAt(geometryOf(workbook, sheet, fonts), sheet, view.scrollLeft / SCALE, view.scrollTop / SCALE, zoom);
    const window = windowOf(workbook, this.#index, scroll, { width: view.clientWidth / SCALE, height: view.clientHeight / SCALE, zoom }, this.#environment), { width, height } = extentOf(sheet, window);
    Object.assign(this.#all.style, { width: `${width * SCALE}px`, height: `${height * SCALE}px` });
    void showPage(this.#canvas, paintWindow(workbook, this.#index, window, this.#environment, { tiles: this.#tiles, active: { row: 1, column: 1 }, selection: [{ top: 1, left: 1, bottom: 1, right: 1 }] }), { fonts, media: workbook.media });
  }

  // Scrolls by so many pixels in each frame.
  async scroll(frames: number, x: number, y: number): Promise<Frame[]> {
    const taken: Frame[] = [];
    let at = await nextFrame().then(now);
    for (let i = 0; i < frames; i++) {
      this.#view.scrollBy(x, y);
      this.draw();
      const script = now() - at;
      await nextFrame();
      const after = now();
      taken.push({ script, whole: after - at });
      at = after;
    }
    return taken;
  }

  // To the last row, or back.
  async jump(to: 'start' | 'end'): Promise<number> {
    await nextFrame();
    const start = now();
    this.#view.scrollTop = to === 'end' ? this.#view.scrollHeight : 0;
    this.draw();
    await nextFrame();
    return now() - start;
  }

  get place(): readonly [x: number, y: number, height: number] {
    return [this.#view.scrollLeft, this.#view.scrollTop, this.#view.scrollHeight];
  }
}

Object.assign(globalThis, { Scrolled });
