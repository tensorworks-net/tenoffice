// How wide words are, once they have been measured: by the font, and by what they were measured with. All in parts of the
// font's size, so that a word is measured once for all sizes unless advances are rounded to a fixed grid.
import type { Font } from '../paint/scene.ts';
import type { TextOptions } from './fonts.ts';

export type WordWidths = Map<string, Map<string, number>>; // of one face, by options and word

const MOST = 50_000;                       // words of one face and setting
const MOST_SETTINGS = 256;                // different sizes of a face, languages and features
const NO_OPTIONS: TextOptions = Object.freeze({});

type Measure = (text: string, font: Font, options: TextOptions) => number;

export class KnownWidths {
  private readonly widthsOf: (font: Font) => WordWidths | undefined;
  private readonly measure: Measure;
  // Mostly the font asked for is the one asked for before, and the same object.
  private font: Font | undefined;
  private options: TextOptions | undefined;
  private words: Map<string, number> | undefined;

  constructor(widthsOf: (font: Font) => WordWidths | undefined, measure: Measure) {
    this.widthsOf = widthsOf;
    this.measure = measure;
  }

  // In points.
  width(text: string, font: Font, options: TextOptions = NO_OPTIONS): number {
    if (!text) return 0;
    if (font !== this.font || options !== this.options) this.words = this.find(font, options);
    const { words } = this;
    if (!words) return 0;
    let width = words.get(text);
    if (width === undefined) {
      if (words.size > MOST) words.clear();
      words.set(text, (width = this.measure(text, font, options)));
    }
    return width * font.size;
  }

  private find(font: Font, options: TextOptions): Map<string, number> | undefined {
    const { rtl, features, language, advanceSteps } = options, all = this.widthsOf(font);
    const key = `${rtl ? 1 : 0}${features?.join() ?? ''} ${advanceSteps ?? ''} ${language ?? ''}`;
    let words = all?.get(key);
    if (all && !words) {
      if (all.size >= MOST_SETTINGS) all.clear();
      all.set(key, (words = new Map()));
    }
    this.font = font;
    this.options = options;
    return words;
  }
}
