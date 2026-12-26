// Prints pages from a browser: each on a sheet of its own, as large as it is, without the browser's margins, date and address.
//
//   await printPages(pages, { images, fonts, title: 'Report' });
//
// They go to the printer as SVG with their fonts, in a frame that nobody sees and that is gone afterwards. A PDF in such a frame would
// be the other way, but Firefox does not let a page print one, and there and in Safari it is not sure to be shown at all.
//
// Chromium takes the size of each sheet from the page, and so does Firefox for a PDF. On paper of another size Firefox makes pages
// smaller to fit. Safari has one size for all, which is chosen in its dialog: pages lying among upright ones are turned there.
//
// All pages are in the frame at once. `range` prints fewer of them.
//
// A page with a Content-Security-Policy has to allow it `style-src 'unsafe-inline'`, `font-src data:` and `img-src blob:`.
import type { Warning } from '../../document/document.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import type { NewCanvas } from '../canvas/layer.ts';
import type { Images } from '../images.ts';
import { withFonts } from '../picture/letters.ts';
import { pagesInRange } from '../range.ts';
import { imagesIn, type Page } from '../scene.ts';
import { element, lines, number } from '../svg/element.ts';
import { toSvg } from '../svg.ts';

export interface PrintOptions {
  readonly images?: Images;                // of the pages, from `loadImages`
  readonly fonts?: Fonts;                  // from files: they come along. Others are taken from the computer
  readonly range?: string;                 // of the pages: '1-3, 5, 8-'. Default all
  readonly title?: string;                 // for the list of what is to be printed, and for the name of a PDF
  readonly language?: string;
  readonly createCanvas?: NewCanvas;       // for what SVG cannot show. Default: those of the browser
  readonly onWarning?: (warning: Warning) => void;
}

export interface PrintableOptions extends PrintOptions {
  readonly href?: (image: string) => string | undefined; // where a picture is. Default: in the text itself, on each page that shows it
  readonly isOneSize?: boolean;            // pages that lie are turned if the first stands, and the other way round
}

// The pages as one document in HTML, to be printed with anything that prints such.
export function printable(given: Iterable<Page>, { images = new Map(), fonts, range, title = '', language, createCanvas, onWarning, href, isOneSize = false }: PrintableOptions = {}): string {
  const { pages, images: shown, names, style = '', missing } = withFonts({ pages: [...pagesInRange(given, range)], images, fonts, createCanvas });
  // What is on the computer will do for printing, but is told.
  if (missing.size) onWarning?.({ message: `Fonts of the computer are printed: ${[...missing].join(', ')}` });
  const sizes = new Map<string, string>(), [first] = pages;
  const sheets = pages.map((page, i) => {
    const { width, height } = isOneSize && first && lies(page) !== lies(first) ? { width: page.height, height: page.width } : page, isTurned = width !== page.width;
    const key = `${number(width)}pt ${number(height)}pt`;
    if (!sizes.has(key)) sizes.set(key, `s${sizes.size + 1}`);
    const scene = isTurned ? [{ type: 'group', items: page.scene, transform: [0, 1, -1, 0, page.height, 0] } as const] : page.scene;
    const svg = toSvg({ width, height, scene }, { images: shown, fonts: names, idPrefix: `p${i + 1}-`, href });
    return `<section class="${sizes.get(key)}">\n${svg}</section>\n`;
  });
  const rules = [
    `@page { size: ${[...sizes.keys()][0] ?? 'auto'}; margin: 0; }`, 'html, body { margin: 0; background: none; }',
    // A sheet that is a little higher than the paper, which Safari counts in whole pixels, would have another one after it.
    'section { overflow: hidden; break-inside: avoid; print-color-adjust: exact; -webkit-print-color-adjust: exact; }', 'section + section { break-before: page; }', 'svg { display: block; }',
    ...Array.from(sizes, ([size, name]) => { const [width, height] = size.split(' '); return `@page ${name} { size: ${size}; margin: 0; }\n.${name} { page: ${name}; width: ${width}; height: calc(${height} - ${isOneSize ? 2 : 0.5}px); }`; }), style,
  ];
  return `<!DOCTYPE html>\n<html${language ? ` lang="${language.replace(/[^\w-]/g, '')}"` : ''}>\n<head>\n<meta charset="utf-8">\n${title && lines(element('title', {}, title))}<style>\n${rules.join('\n')}\n</style>\n</head>\n<body>\n${sheets.join('')}</body>\n</html>\n`;
}

const lies = ({ width, height }: Page): boolean => width > height;

// ---- in a browser ----

const PATIENCE = 60_000;                   // milliseconds that the frame of a browser stays which does not say when it has printed

// Opens the browser's dialog. It is done when that is closed again, as far as the browser tells.
export async function printPages(pages: Iterable<Page>, options: PrintOptions = {}): Promise<void> {
  const chosen = [...pagesInRange(pages, options.range)], { images = new Map(), title } = options, isApple = navigator.vendor.startsWith('Apple');
  // Each picture is there once, however many pages show it.
  const addresses = new Map<string, string>(), before = document.title;
  for (const id of new Set(chosen.flatMap(({ scene }) => [...imagesIn(scene)]))) {
    const image = images.get(id);
    if (image && !image.scene) addresses.set(id, URL.createObjectURL(new Blob([image.media.data as Uint8Array<ArrayBuffer>], { type: image.media.type })));
  }
  const frame = document.createElement('iframe');
  const clean = (): void => { frame.remove(); addresses.forEach((address) => { URL.revokeObjectURL(address); }); };
  try {
    frame.title = title ?? '';
    frame.tabIndex = -1;
    frame.ariaHidden = 'true';
    // It is laid out only if it is shown, wherever that may be.
    Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '1px', height: '1px', border: '0' });
    frame.srcdoc = printable(chosen, { ...options, range: undefined, href: (id) => addresses.get(id), isOneSize: isApple });
    await new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); document.body.append(frame); });
    const inside = frame.contentWindow!;
    await Promise.all([...Array.from(inside.document.fonts, (face) => face.load().catch(() => {})), ...Array.from(addresses.values(), (address) => decoded(address))]);
    const isOver = new Promise((resolve) => { inside.addEventListener('afterprint', resolve, { once: true }); });
    if (title) document.title = title;      // by which Chromium names a PDF
    inside.focus();
    inside.print();
    await isOver;
  } catch (error) {
    clean();
    throw error;
  } finally {
    if (title && document.title === title) document.title = before;
  }
  // Safari says so at once, and still needs the frame while its dialog is open: until somebody does something on the page again.
  if (!isApple) return clean();
  const events = ['pointerdown', 'keydown'], stop = (): void => { clearTimeout(timer); events.forEach((name) => { removeEventListener(name, stop, true); }); clean(); }, timer = setTimeout(stop, PATIENCE);
  events.forEach((name) => { addEventListener(name, stop, true); });
}

async function decoded(address: string): Promise<void> {
  const image = new Image();
  image.src = address;
  await image.decode().catch(() => {});
}
