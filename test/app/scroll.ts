// A sheet that is scrolled, as an application would have it (examples/together/view/sheets.ts), without what writing in it takes:
// for test/scroll.browser.ts, which measures it.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT as SCALE, type Item, type Page, showPage } from '@tensorworks-net/tenoffice/core/paint';
import { read, type SheetView, type Workbook } from '@tensorworks-net/tenoffice/sheets';
import { extentOf, geometryOf, loadPainters, paintAhead, paintWindow, prepare, scrollAt, ScrollTrack, SheetTiles, windowOf, type SheetEnvironment } from '@tensorworks-net/tenoffice/sheets/layout';

const now = (): number => performance.now(), nextFrame = (): Promise<number> => new Promise(requestAnimationFrame);
const SPARE = 8;                           // milliseconds of a frame, up to which more is painted than is in sight
export interface Frame { readonly script: number; readonly whole: number }
export interface Opened { readonly read: number; readonly prepare: number; readonly first: number; readonly rows: number; readonly columns: number }

// The page without the word that parts of it are worth a picture of their own: what that is good for.
const plainly = new WeakMap<Item, Item>();
function plain(item: Item): Item {
  if (item.type !== 'group' || (!item.isLasting && item.items.length > 200)) return item;
  let found = item.isLasting ? plainly.get(item) : undefined;
  if (!found) plainly.set(item, (found = { ...item, isLasting: false, ...(!item.isLasting && { items: item.items.map(plain) }) }));
  return found;
}

export class Scrolled {
  readonly #view = document.body.appendChild(document.createElement('div'));
  readonly #all = this.#view.appendChild(document.createElement('div'));
  readonly #canvas = this.#all.appendChild(document.createElement('canvas'));
  readonly #fonts = canvasFonts();
  readonly #tiles = new SheetTiles();
  readonly #track = new ScrollTrack();
  #workbook!: Workbook;
  #environment!: SheetEnvironment;
  #index = 0;
  zoom = 1;
  isPlain = false;                         // for comparing

  // The sheet that was open, or that with the most cells. `view` is laid over what the file says.
  async open(data: Uint8Array, { zoom = 1, sheet, view, isPlain = false }: { zoom?: number; sheet?: number; view?: Partial<SheetView>; isPlain?: boolean } = {}): Promise<Opened> {
    const start = now(), given = await read(data), wasRead = now();
    const size = ({ grid: { used }, state }: Workbook['sheets'][number]): number => (used && (state ?? 'visible') === 'visible' ? (used.bottom + 1) * (used.right + 1) : 0);
    this.#index = sheet ?? given.sheets.reduce((best, one, i) => (size(one) > size(given.sheets[best]!) ? i : best), 0);
    this.#workbook = view ? { ...given, sheets: given.sheets.map((one, i) => (i === this.#index ? { ...one, view: { ...one.view, ...view } } : one)) } : given;
    this.#environment = await prepare(this.#workbook, { fonts: this.#fonts, ...await loadPainters(this.#workbook) });
    Object.assign(this, { zoom, isPlain });
    const prepared = now();
    this.draw();
    await nextFrame();
    await nextFrame();
    const { used } = this.#workbook.sheets[this.#index]!.grid;
    return { read: wasRead - start, prepare: prepared - wasRead, first: now() - prepared, rows: (used?.bottom ?? 0) + 1, columns: (used?.right ?? 0) + 1 };
  }

  draw(): void {
    const start = now();
    const { zoom } = this, workbook = this.#workbook, sheet = workbook.sheets[this.#index]!, view = this.#view, fonts = this.#fonts;
    const scroll = scrollAt(geometryOf(workbook, sheet, fonts), sheet, Math.abs(view.scrollLeft) / SCALE, this.#track.at(view.scrollTop / SCALE), zoom);
    const window = windowOf(workbook, this.#index, scroll, { width: view.clientWidth / SCALE, height: view.clientHeight / SCALE, zoom }, this.#environment), { width, height } = extentOf(sheet, window);
    view.dir = sheet.view?.rtl ? 'rtl' : 'ltr'; // then the browser begins on the right, and counts from there with negative numbers
    Object.assign(this.#all.style, { width: `${width * SCALE}px`, height: `${this.#track.length(height) * SCALE}px` });
    const options = { tiles: this.#tiles, active: { row: 1, column: 1 }, selection: [{ top: 1, left: 1, bottom: 1, right: 1 }] };
    const page: Page = paintWindow(workbook, this.#index, window, this.#environment, options);
    void showPage(this.#canvas, this.isPlain ? { ...page, scene: page.scene.map(plain) } : page, { fonts, media: workbook.media });
    if (!this.isPlain) paintAhead(workbook, this.#index, window, this.#environment, options, () => now() - start < SPARE);
  }

  // Scrolls by so many pixels in each frame, further into the sheet.
  async scroll(frames: number, x: number, y: number): Promise<Frame[]> {
    const taken: Frame[] = [];
    let at = await nextFrame().then(now);
    for (let i = 0; i < frames; i++) {
      this.#view.scrollBy(this.#view.dir === 'rtl' ? -x : x, y);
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
