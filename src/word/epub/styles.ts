// The style sheet of a book, made of the styles that the HTML writer gives each element. Readers choose how large the text is, and
// everything that goes with it is measured in that.
import { parseDeclarations } from '../../core/html/css.ts';

const ABSOLUTE = /^(?:border(?!-spacing)|font-family$|list-style-type$)/; // lines stay as thin as they are

// Lengths in points as shares of the size of the text of the book.
function relative(name: string, value: string, size: number): string {
  return ABSOLUTE.test(name) ? value : value.replace(/(?<![\w.])(-?(?:\d+(?:\.\d+)?|\.\d+))pt\b/g, (_, number: string) => `${Math.round((Number(number) / size) * 1000) / 1000}rem`);
}

// Books may not say the direction here, but only as an attribute.
export const directionIn = (style: string): string | undefined => parseDeclarations(style).find(({ name }) => name === 'direction')?.value;

export const declarations = (style: string, size: number): string => parseDeclarations(style)
  .filter(({ name }) => !name.startsWith('mso-') && name !== 'direction').map(({ name, value }) => `${name}: ${relative(name, value, size)}`).join('; ');

export class Classes {
  readonly #size: number;
  readonly #names = new Map<string, string>(); // by what they say

  // `size` is that of the text of the book, in points.
  constructor(size: number) { this.#size = size; }

  // The class that looks like this, or undefined if there is nothing to see.
  of(style: string): string | undefined {
    const said = declarations(style, this.#size);
    if (!said) return undefined;
    let name = this.#names.get(said);
    if (!name) this.#names.set(said, (name = `s${this.#names.size + 1}`));
    return name;
  }

  rules(): string { return [...this.#names].map(([said, name]) => `.${name} { ${said} }\n`).join(''); }
}
