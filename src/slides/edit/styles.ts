// List styles that say by themselves what a text looks like, for when what was below them is another: the master's styles
// and the presentation's defaults, which a text comes to when it goes elsewhere.
import type { ListStyle } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';

export type Styles = readonly (ListStyle | undefined)[]; // the weakest first

// What holds where nothing is said.
const PLAIN_CHARACTER: CharacterProps = {
  font: { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' }, size: 18, bold: false, italic: false, underline: 'none', strike: 'none', caps: 'none', color: { theme: 'tx1' }, baseline: 0, spacing: 0, kerning: 0,
};
const PLAIN_PARAGRAPH: ParagraphProps = {
  align: 'left', indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, bullet: { type: 'none' }, rtl: false, defaultTabSize: 72,
};

// `own`, and whatever is not said in it though it is said `below`: that is as if nothing had been.
function against<T extends CharacterProps | ParagraphProps>(own: T, plain: T, below: T): T {
  const says = (key: string): boolean => Object.hasOwn(below, key) || (key === 'color' && 'fill' in below), has = (key: string): boolean => Object.hasOwn(own, key) || (key === 'color' && 'fill' in own);
  const missing = Object.fromEntries(Object.entries(plain).filter(([key]) => says(key) && !has(key)));
  const font = (own as CharacterProps).font, under = (below as CharacterProps).font;
  return { ...missing, ...own, ...(font && under && { font: { ...PLAIN_CHARACTER.font, ...font } }) };
}

export const plainCharacter = (own: CharacterProps, below: Styles | undefined, level: number): CharacterProps => against(own, PLAIN_CHARACTER, below ? cascadeCharacter(below, level) : PLAIN_CHARACTER);

// Where one style says that there is no bullet, the one that another had still stands beside that.
function withoutOldBullet(props: ParagraphProps): ParagraphProps {
  if (props.bullet?.type !== 'none') return props;
  const { text: _, scheme: __, start: ___, picture: ____, ...bullet } = props.bullet;
  return { ...props, bullet };
}

// All that several styles come to, level by level, so that it holds whatever is said `below`; if that is not known,
// whatever could be.
export const flat = (styles: Styles, below?: Styles): ListStyle => ({
  levels: Array.from({ length: 9 }, (_, level) => ({
    paragraph: withoutOldBullet(against(cascadeParagraph(styles, level, {}), PLAIN_PARAGRAPH, below ? cascadeParagraph(below, level, {}) : PLAIN_PARAGRAPH)),
    character: plainCharacter(cascadeCharacter(styles, level), below, level),
  })),
});
