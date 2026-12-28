// Our pages as pictures and words: on a canvas as an application shows them, or, to compare them with LibreOffice's, by
// way of our own PDF through the programs that read its PDFs. No two programs draw the edges of letters alike or agree
// on where a word ends, and so what is left of a difference is in the page.
import { spawn } from 'node:child_process';
import { buffer } from 'node:stream/consumers';
import { type Images, imagesIn, loadImages } from '../../src/core/paint/images.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import type { PageEnvironment } from '../../src/core/paint/pages.ts';
import { toPdf } from '../../src/core/paint/pdf.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import { DOT, SCREEN } from '../../src/sheets/layout/sizes.ts';
import type { PageSetup, Workbook } from '../../src/sheets/model.ts';
import { accessSlide } from '../../src/slides/layout/access/index.ts';
import { accessPage } from '../../src/word/layout/access/index.ts';
import { type OpenedDocument, pagesOf } from '../documents.ts';
import { canvas, decodeImage, fonts, fontsOf, newCanvas, paintOptions } from '../environment.ts';
import { USUAL_MARGINS } from '../../src/sheets/layout/print/setup.ts';
import type { Pixels } from './pictures.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { asInLibreOffice, linesAsInLibreOffice } from './as-in-libreoffice.ts';
import { labHyphens } from '../fonts/hyphens.ts';
import { against } from './reference.ts';
import { heldAt, withPresent } from './moment.ts';

// A page is painted with the fonts it was laid out with, which know what its document says about them.
const ofPages = new WeakMap<Page, Fonts>();
export const fontsOfPage = (page: Page | undefined): Fonts => (page && ofPages.get(page)) ?? fonts;

// LibreOffice had no dictionaries in the lab, and so has divided no words.
let hyphens: ReturnType<typeof labHyphens> | undefined;

interface LayOutOptions extends Pick<PageEnvironment, 'fileName' | 'now'> {
  readonly likeLibreOffice?: boolean;      // with its rows and columns, which it prints in another size than Excel does, and all that is of today as of `now`
  readonly random?: number;                // what random numbers are then
  readonly tagged?: boolean;               // the pages say what is on them, for a PDF
}
const READERS = { word: accessPage, slides: accessSlide, sheets: undefined, visio: undefined };

// Not more than so many pages. Some show the file's name, and LibreOffice was given all files by the same one.
export async function layOut(opened: OpenedDocument, most: number, options: LayOutOptions = {}): Promise<Page[]> {
  const { likeLibreOffice, now, random = 0.1 } = options;
  return likeLibreOffice && now ? heldAt({ now, random }, async () => laidOut(await withPresent(opened), most, options)) : laidOut(opened, most, options);
}

// Excel lays sheets out on the papers that its printer has, and this one had Letter, Legal, Executive, A5 and B5. A sheet for
// another is on Letter, but A4 that is not fitted to its pages: what is inside of its margins is made smaller, in whole percents
// and once more so together with the scale of the sheet, to have room inside of the same margins on Letter. It begins at the margin of the short
// sides and is in the middle between those of the long ones, where what is centered comes a little further (asked with 22
// workbooks).
const LETTER = { paper: 1, width: undefined, height: undefined } as const, THERE: ReadonlySet<number | undefined> = new Set([1, 5, 7, 11, 13]);
const A4 = 9, SHORT = [595.3, 612] as const, LONG = [841.9, 792] as const, SPARE = 7;
// Printable edges of the lab printer in Excel 2021, in dots. In landscape the narrow
// margin is at the top. Measured with centered and uncentered cells on all five papers.
function printable(given: typeof USUAL_MARGINS, paper: number | undefined, landscape: boolean): typeof USUAL_MARGINS {
  const metric = paper === 11 || paper === 13, narrow = paper === 7 ? 94 : 76, side = metric ? 94 : 96;
  return {
    ...given,
    left: Math.max(given.left, (metric ? 102 : 104) * DOT), right: Math.max(given.right, (landscape ? side : narrow) * DOT),
    top: Math.max(given.top, (landscape ? narrow : side) * DOT), bottom: Math.max(given.bottom, (landscape ? side : 96) * DOT),
  };
}
// On Letter and Legal the lab printer reserves eight dots and one per whole half inch of
// margin across the short side, one per whole inch along the long side. Excel 2021 needs
// another dot where there is no repeated title. Other papers have different limits.
function printEdges({ paper, landscape, margins }: PageSetup) {
  if (!margins || (paper !== 1 && paper !== 5)) return undefined;
  const { left, right, top, bottom } = margins;
  const reserve = (before: number, after: number, step: number) => (8 + Math.floor(before / step) + Math.floor(after / step)) * DOT;
  return { width: reserve(left, right, landscape ? 72 : 36), height: reserve(top, bottom, landscape ? 36 : 72), extra: DOT };
}
// Excel 2021 keeps the A4 page breaks before scaling to Letter. Measured at both sides
// of the last row with 90 combinations of heights and scales. The short side varies by
// a few dots with the margins. Use the limit near one inch on either side.
const A4_SHORT = 4946 * DOT, A4_LONG = 7008 * DOT;
type PaperBreaks = Map<string, { width: number; height: number; scale: number }>;
const onItsPapers = (workbook: Workbook, paginateFor: PaperBreaks): Workbook => ({
  ...workbook, sheets: workbook.sheets.map((sheet) => {
    const { page = {} } = sheet, { paper, landscape = false, margins: given = USUAL_MARGINS } = page;
    const margins = printable(given, paper, landscape);
    if (paper !== A4 || page.fitWidth !== undefined || page.fitHeight !== undefined) return { ...sheet, page: { ...page, ...(!THERE.has(paper) && LETTER), margins } };
    const { left, right, top, bottom } = margins, along = landscape ? left + right : top + bottom;
    paginateFor.set(sheet.id, {
      width: Math.max(1, (landscape ? A4_LONG : A4_SHORT) - left - right),
      height: Math.max(1, (landscape ? A4_SHORT : A4_LONG) - top - bottom),
      scale: Math.min(4, Math.max(0.1, page.scale || 1)),
    });
    const percent = (part: number): number => Math.floor(part * 100 + 1e-6) / 100, times = percent((LONG[1] - along - SPARE) / (LONG[0] - along)), scale = percent((page.scale || 1) * times);
    const placed = (before: number, after: number, isLong: boolean, isCentered = false): readonly [number, number] => {
      const [length, there] = isLong ? LONG : SHORT, room = times * (length - before - after), start = isLong ? before : (there + before - after - room) / 2;
      const at = isCentered ? (start + there - after - room) / 2 : start;
      return [at, there - at - room];
    };
    const [x, beside] = placed(left, right, landscape, page.centerHorizontally), [y, below] = placed(top, bottom, !landscape, page.centerVertically);
    return { ...sheet, page: { ...page, ...LETTER, scale, margins: { ...margins, left: x, right: beside, top: y, bottom: below } } };
  }),
});

async function laidOut(opened: OpenedDocument, most: number, { likeLibreOffice, tagged, random: _, ...more }: LayOutOptions): Promise<Page[]> {
  const pages: Page[] = [], own = fontsOf(opened.document), environment = { fonts: own, fileName: `doc.${opened.format}`, ...(against() && { hyphenate: (hyphens ??= labHyphens()), locale: 'en-US' }), ...more };
  const like = likeLibreOffice && !against() && opened.app === 'sheets', asThere = { ...environment, ...(like && { paper: SCREEN, emptyPages: false }), access: tagged ? READERS[opened.app] : undefined };
  const paginateFor: PaperBreaks = new Map();
  const printer = against() && opened.app === 'sheets' ? { paginateFor, printEdges } : undefined;
  if (printer) opened = { ...opened, document: onItsPapers(opened.document as Workbook, paginateFor) };
  if (like) opened = { ...opened, document: asInLibreOffice(opened.document as Workbook, own, opened.format) };
  if (likeLibreOffice && opened.app === 'word' && !against()) opened = { ...opened, document: linesAsInLibreOffice(opened.document as WordDocument) };
  // Word makes its PDFs of the content without its markup (tools/office/check.ps1), and so tracked changes are in them as if accepted.
  if (against() && opened.app === 'word') opened = { ...opened, document: withoutMarkup(opened.document as WordDocument) };
  for (const page of await pagesOf(opened, { ...asThere, ...printer } as PageEnvironment)) {
    pages.push(page);
    ofPages.set(page, own);
    if (pages.length >= most) break;
  }
  return pages;
}

const withoutMarkup = (document: WordDocument): WordDocument => ({ ...document, settings: { ...document.settings, hidesChanges: true } });

export const picturesOf = ({ document }: OpenedDocument, pages: readonly Page[]): Promise<Images> =>
  loadImages(document.media, new Set(pages.flatMap(({ scene }) => [...imagesIn(scene)])), { decode: decodeImage, fonts: fontsOf(document) });

// As on a screen: borders thinner than a pixel are one wide, as they are in what Poppler makes of a PDF.
export function painted(page: Page, images: Images, dpi: number): Pixels {
  const { width, height, scene } = page, scale = dpi / 72, { canvas: sheet, context } = canvas(Math.round(width * scale), Math.round(height * scale));
  context.scale(scale, scale);
  paintScene(context, scene, { ...paintOptions, fonts: fontsOfPage(page), images, crisp: true });
  return context.getImageData(0, 0, sheet.width, sheet.height);
}

export const pdfOf = (pages: readonly Page[], images: Images, more?: Parameters<typeof toPdf>[1]): Uint8Array => toPdf(pages, { createCanvas: newCanvas, ...more, images, fonts: fontsOfPage(pages[0]) });

export const rasterized = async (pdf: Uint8Array, dpi: number): Promise<Pixels[]> => pictures(await poppler('pdftoppm', ['-r', String(dpi), '-'], pdf));

function poppler(program: string, options: readonly string[], pdf: Uint8Array): Promise<Buffer> {
  const { stdin, stdout } = spawn(program, options, { stdio: ['pipe', 'pipe', 'ignore'] });
  stdin.on('error', () => {});             // it may have given up before it has read everything
  stdin.end(pdf);
  return buffer(stdout);
}

// PPM files, one after the other: a line with the size, one with the largest value, and red, green, blue.
function pictures(data: Buffer): Pixels[] {
  const found: Pixels[] = [];
  for (let at = 0; at < data.length; ) {
    const [header, width = 0, height = 0] = /^P6\s(\d+)\s(\d+)\s255\s/.exec(data.toString('latin1', at, at + 40))?.map((text, i) => (i ? Number(text) : text.length)) as number[] ?? [];
    if (!header) break;
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    at += header;
    for (let to = 0; to < pixels.length; to += 4, at += 3) {
      pixels[to] = data[at]!;
      pixels[to + 1] = data[at + 1]!;
      pixels[to + 2] = data[at + 2]!;
    }
    found.push({ width, height, data: pixels });
  }
  return found;
}
