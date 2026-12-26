// Whether a file was changed by a program after Office had put a picture of it in. Such a pair says nothing about how we
// draw. Office writes down as well how many slides and words there are and what they are called, and a metafile has its
// words in it: what does not fit was put in or taken out later. It gives all parts of a file one date: one that is younger
// than the picture was exchanged. What only looks different by now is in a list.
import type { OfficeDocument } from '../../src/core/document/document.ts';
import { Package } from '../../src/core/package/opc.ts';
import { child, elements, textContent } from '../../src/core/package/xml.ts';
import type { Scene } from '../../src/core/paint/scene.ts';

// Changed by hand: the picture shows other shapes, colors or places than the file has.
const KNOWN: ReadonlySet<string> = new Set(`tdf104201 arc-validiert reference-depth smartart-picture-strip smartart-shared-shape-paragraphs smartart-cycle-matrix
  smartart-linear-rule-vert reference-deleted-layouts cht-legend-props Individual-Slide transparency SamplePresentation
  placeholder stress013 tdf143222 master-slides clip-vertical-overflow tdf128684 hover_hyperlink cool16183_Cycle3Colors
  custgeom-overlapping-contours custgeom-placeholder tdf120028 powerpoint_run_hyperlink pptx_chart template
  AsposeChartModified par-known-styles sty-behav-props`.split(/\s+/));

// Templates of Office 2007 whose pictures have bars for the words that are to be typed.
const BARS = /^(Equity|Median|Oriel|Origin|Urban)(Fax|Letter|Report|Resume)_TP/;

const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const count = (text: string): number => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

export const textsOf = (scene: Scene): string[] => scene.flatMap((item) => (item.type === 'group' ? textsOf(item.items) : item.type === 'text' ? [item.text] : []));

// All runs of text in a part of a document, a line for each paragraph.
function textIn(value: unknown): string {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return '';
  if (Array.isArray(value)) return value.map(textIn).join('');
  const { text, content, props: _, ...rest } = value as Record<string, unknown>;
  if (typeof text === 'string') return text;
  return `${textIn(content)}${content ? '\n' : ''}${textIn(text)}${Object.values(rest).map(textIn).join('')}`;
}

// How much of one text another has, by the letters that follow each other: they are cut into other pieces, in another order.
const pairsOf = (text: string): string[] => Array.from(text.slice(1), (letter, i) => text[i]! + letter);
function share(of: string, by: string): number {
  const there = new Map<string, number>(), wanted = pairsOf(of);
  for (const pair of pairsOf(by)) there.set(pair, (there.get(pair) ?? 0) + 1);
  let found = 0;
  for (const pair of wanted) {
    const left = there.get(pair) ?? 0;
    if (left > 0) found++;
    there.set(pair, left - 1);
  }
  return found / (wanted.length || 1);
}

// The parts of a zip file that were written later than its thumbnail, by the times in its directory.
const CENTRAL = 0x02014b50, END = [0x50, 0x4b, 5, 6], HEADER = 46, MINUTES = 10;
export function writtenLater(data: Uint8Array): string[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), times = new Map<string, number>(), decoder = new TextDecoder();
  let end = data.length - 22;
  while (end > 0 && !END.every((byte, i) => data[end + i] === byte)) end--;
  for (let at = end > 0 ? view.getUint32(end + 16, true) : end; at >= 0 && at + HEADER <= end && view.getUint32(at, true) === CENTRAL;) {
    const time = view.getUint16(at + 12, true), date = view.getUint16(at + 14, true), size = view.getUint16(at + 28, true);
    times.set(decoder.decode(data.subarray(at + HEADER, at + HEADER + size)), Date.UTC(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63) / 60_000);
    at += HEADER + size + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const picture = [...times].find(([name]) => /thumbnail\.\w+$/i.test(name))?.[1];
  return picture === undefined ? [] : [...times].filter(([name, time]) => /^\/?(ppt|word|xl)\/.*[^/]$/.test(name) && time > picture + MINUTES).map(([name]) => name);
}

interface Seen {
  readonly name: string;                   // of the file, without its extension
  readonly source?: Package;               // absent: an old format, which tells less
  readonly later?: readonly string[];      // parts of the file
  readonly document: OfficeDocument & { readonly slides?: readonly unknown[]; readonly sheets?: readonly { readonly name: string }[]; readonly body?: unknown };
  readonly page: Scene;                    // our picture
  readonly picture?: Scene;                // Office's, if it is a metafile
  readonly isBlank?: boolean;              // there is nothing on Office's, and something on ours
}

// In what the file does not fit what Office said of it; undefined if it fits.
export function changeOf({ name, source, later = [], document, page, picture, isBlank }: Seen): string | undefined {
  if (KNOWN.has(name)) return 'known';
  if (BARS.test(name)) return 'bars instead of words';
  if (later.length) return `${later.length} parts are younger, as ${later[0]}`;
  if (isBlank) return 'a blank picture'; // most often of the template that a program filled in
  if (picture) {
    const theirs = letters(textsOf(picture).join('')), ours = letters(textsOf(page).join(''));
    if (theirs.length < 10 && ours.length > 40) return `a picture without text, and ${ours.length} letters here`;
    if (theirs.length >= 10 && share(theirs, ours) < 0.8) return `${Math.round(100 * share(theirs, ours))} % of the picture's letters are here`;
    if (theirs.length >= 10 && share(ours, theirs) < 0.5) return `${Math.round(100 * share(ours, theirs))} % of the letters here are in the picture`;
  }
  const about = source?.xml('/docProps/app.xml');
  if (!about) return undefined;
  const said = (what: string): string => textContent(child(about, `ep:${what}`) ?? [...elements(about)].find((element) => element.name.endsWith(what)));
  const titles = [...elements([...elements(about)].find((element) => element.name.endsWith('TitlesOfParts')))].flatMap((list) => [...elements(list)].map((title) => letters(textContent(title))));
  const { slides, sheets, body } = document, words = Number(said('Words') || NaN);
  if (slides) {
    const slideCount = Number(said('Slides') || NaN), first = titles.at(-slideCount), text = letters(textIn(slides[0]));
    if (slideCount !== slides.length) return `${slideCount} slides, now ${slides.length}`;
    // A slide without a title has one that differs from language to language: one that has the words of its title somewhere is as it was.
    if (first && !first.includes('powerpoint') && !text.includes(first) && slides.some((slide, i) => i > 0 && titles.at(i - slideCount) && letters(textIn(slide)).includes(titles.at(i - slideCount)!))) return `the first slide was called ${first}`;
  }
  const now = count(textIn(slides ?? body));
  if (words > 2 * now + 20 || now > 2 * words + 20) return `${words} words, now ${now}`;
  const missing = sheets && titles.length && sheets.filter((sheet) => !titles.includes(letters(sheet.name))).length;
  return missing ? `${missing} sheets with other names` : undefined;
}
