// The styles of a Pages document as those of Word. There every change that somebody makes to a text by hand is a style too, one without a
// name that is based on the one with a name: here that is the style with the name, and what is different is said by the paragraph itself.
import { setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Reading } from '../../core/iwa/reading.ts';
import { labelOf } from '../../core/iwa/story.ts';
import { characterOf, paragraphOf } from '../../core/iwa/style.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { font } from '../content.ts';
import type { List, ListDefinition, ListLevel, Style } from '../model.ts';

export interface Looks { readonly paragraph: ParagraphProps; readonly character: CharacterProps }
export interface StyledText extends Looks { readonly all: Looks } // what is said beside the style, and all that holds in the end

// What has to be said if something that a style has is not there.
const NEUTRAL: ReadonlyMap<string, unknown> = new Map<string, unknown>(Object.entries({
  bold: false, italic: false, underline: 'none', strike: 'none', caps: 'none', script: 'normal', raise: 0, spacing: 0,
  keepLines: false, keepWithNext: false, pageBreakBefore: false, indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, tabs: [],
}));
export function difference<T extends object>(own: T, base: T): T {
  const before = new Map<string, unknown>(Object.entries(base)), after = new Map<string, unknown>(Object.entries(own));
  for (const [name, value] of before) if (after.has(name) && equal(after.get(name), value)) after.delete(name);
  else if (!after.has(name) && NEUTRAL.has(name)) after.set(name, NEUTRAL.get(name));
  return Object.fromEntries(after) as T;
}

const HEADING = /^(?:heading|überschrift|titre|encabezado|titolo|kop|rubrik)(?: ?([1-9]))?$/i;
const NUMBERS = ['decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter'] as const, AROUND = [['', '.'], ['(', ')'], ['', ')']] as const;
const SCHEMES: ReadonlyMap<string, readonly [format: string, before: string, after: string]> = new Map<string, readonly [string, string, string]>([
  ...(['arabic', 'romanUc', 'romanLc', 'alphaUc', 'alphaLc'] as const).flatMap((name, i) => (['Period', 'ParenBoth', 'ParenR'] as const).map((kind, j) => [`${name}${kind}`, [NUMBERS[i]!, AROUND[j]![0], AROUND[j]![1]]] as const)),
  ['ea1ChsPeriod', ['chineseCountingThousand', '', '.']], ['ea1ChtPeriod', ['taiwaneseCountingThousand', '', '.']], ['circleNumDbPlain', ['decimalEnclosedCircle', '', '']],
]);

export class PagesStyles {
  readonly styles: Record<string, Style> = { Normal: { type: 'paragraph', name: 'Normal', default: true } };
  readonly lists: Record<string, List> = {};
  readonly listDefinitions: Record<string, ListDefinition> = {};
  readonly #reading: Reading;
  readonly #names = new Map<number, string>(); // of Word's styles, by the numbers of these
  readonly #known = new Map<number, StyledText>();
  readonly #running = new Map<string, string>(); // the list that goes on, by what defines it

  constructor(reading: Reading) { this.#reading = reading; }

  #all(id: number | undefined): Looks {
    const { styles } = this.#reading, { defaultTabSize: _, ...paragraph } = paragraphOf(styles.look(id, 12));
    return { character: withFonts(characterOf(styles.look(id, 11))), paragraph };
  }

  of(id: number | undefined): StyledText {
    if (id === undefined) return { paragraph: {}, character: {}, all: { paragraph: {}, character: {} } };
    const known = this.#known.get(id);
    if (known) return known;
    const all = this.#all(id), named = this.#named(id), style = named === undefined ? undefined : this.#styleOf(named), base = named === undefined ? { paragraph: {}, character: {} } : this.#all(named);
    const found = { all, paragraph: { ...(style && { style }), ...difference(all.paragraph, base.paragraph) }, character: difference(all.character, base.character) };
    this.#known.set(id, found);
    return found;
  }

  #named(id: number): number | undefined {
    const { styles } = this.#reading;
    let at: number | undefined = id;
    for (let i = 0; at !== undefined && i < 50; i++) { if (!styles.isVariation(at) && styles.name(at)) return at; at = styles.parent(at); }
    return undefined;
  }

  #styleOf(id: number): string {
    const known = this.#names.get(id);
    if (known) return known;
    const { styles, file } = this.#reading, title = styles.name(id)!, isHeading = HEADING.exec(title) ?? HEADING.exec(styles.identifier(id)?.replace(/^.*paragraphstyle-/i, '') ?? ''), level = Number(isHeading?.[1] ?? 1) - 1;
    const plain = title.replace(/[^\p{L}\p{N}]+/gu, '') || 'Style', isBuiltIn = isHeading?.[1] !== undefined;
    let name = isBuiltIn ? `Heading${level + 1}` : plain;
    for (let i = 2; Object.hasOwn(this.styles, name); i++) name = `${plain}${i}`;
    this.#names.set(id, name);
    const { paragraph, character } = this.#all(id), next = file.get(id)?.message(12)?.reference(42), following = next === undefined ? undefined : this.#named(next);
    // First by itself, for the style after it may be this one, or have it after itself.
    const style: Style = { type: 'paragraph', name: isBuiltIn ? `heading ${level + 1}` : title, basedOn: 'Normal', quick: true, ...(!isBuiltIn && { custom: true }), paragraph: { ...paragraph, ...(isHeading && { outlineLevel: level }) }, character };
    setEntry(this.styles, name, style);
    if (following !== undefined && following !== id) setEntry(this.styles, name, { ...style, next: this.#styleOf(following) });
    return name;
  }

  // The list that a paragraph is in, and where its text begins if that is not as the list says. `start` begins it anew.
  listOf(id: number | undefined, level: number, { all }: StyledText, start: number | undefined): ParagraphProps {
    const { styles, pictureOf } = this.#reading, look = styles.look(id), size = all.character.size ?? 11, key = `${id} ${size}`, own = labelOf(look, level);
    if (id === undefined || !own || own.bullet.type === 'none') return own ? { indentStart: numberOf(all.paragraph.indentStart) + own.at } : {};
    if (!Object.hasOwn(this.listDefinitions, key)) {
      const levels = Array.from({ length: 9 }, (_, i): ListLevel => {
        const label = labelOf(look, i), bullet = label?.bullet, [format = 'decimal', before = '', after = '.'] = (bullet?.type === 'number' && SCHEMES.get(bullet.scheme ?? '')) || [];
        const paragraph = { indentStart: (label?.at ?? 0) + (label?.width ?? 0) * size, indentFirst: -(label?.width ?? 0) * size }, picture = pictureOf(label?.media);
        const character: CharacterProps = bullet && bullet.type !== 'none' ? { ...(typeof bullet.color === 'object' && { color: bullet.color }), ...(bullet.font && { font: font(bullet.font) }), ...(typeof bullet.size === 'object' && 'relative' in bullet.size && { size: Math.round(bullet.size.relative * size * 2) / 2 }) } : {};
        if (bullet?.type === 'number') return { format, text: label!.isTiered ? `${Array.from({ length: i + 1 }, (_, j) => `%${j + 1}`).join('.')}${after}` : `${before}%${i + 1}${after}`, paragraph, character };
        return { format: bullet?.type === 'character' ? 'bullet' : 'none', text: bullet?.type === 'character' ? bullet.text ?? '' : '', ...(picture !== undefined && { picture }), paragraph, character };
      });
      setEntry(this.listDefinitions, key, { type: 'hybrid', levels });
    }
    let list = this.#running.get(key);
    if (list === undefined || (start !== undefined && own.bullet.type === 'number')) {
      list = String(Object.keys(this.lists).length + 1);
      setEntry(this.lists, list, { definition: key, ...(start !== undefined && { overrides: { [level]: { start } } }) });
      this.#running.set(key, list);
    }
    const indent = numberOf(all.paragraph.indentStart);
    return { list: { id: list, level }, ...(indent > 0 && { indentStart: indent + own.at + own.width * size, indentFirst: -own.width * size }) };
  }
}
// Word has a font for each kind of script.
export const withFonts = (props: CharacterProps): CharacterProps => (props.font?.latin ? { ...props, font: font(props.font.latin) } : props);
export const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);
