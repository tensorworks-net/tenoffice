// The colors that a page has for its text as such. A browser says with each piece that is copied that it is nearly black on
// white, or nearly white on black. That is how the page looked, and not what somebody chose for these words: where they are
// put, they take the colors from there. What stands out from the rest of the text keeps its color.
import { luminance } from '../color.ts';
import { isElement, type XmlElement } from '../package/xml.ts';
import { Styles, type Styled } from './style.ts';
import { cssColor, cssFonts } from './values.ts';

type Rgb = string | undefined;             // 'FFFFFF'
interface Letters { readonly text: Rgb; readonly ground: Rgb; readonly isInCell: boolean; count: number }

const CLEAR = 6.9;                         // the contrast of text that is made to be read. Remarks in gray have less
const FAINT = 2.5;                         // cannot be read well
const WHITE = 'FFFFFF', LINK = '#0563C1';

const DEFAULTS = 'pre,code,tt,kbd,samp,listing,xmp{font-family:monospace}';
const CELL = /^(?:t[dhr]|thead|tbody|tfoot)$/; // where a color is somebody's choice
const HIDDEN = /^(?:head|script|style|template|title|xml|noscript)$/;

export interface GroundOptions {
  readonly isOffice?: boolean;             // written by a program that says itself when a color is nobody's choice; then only black is none
  readonly keepsCode?: boolean;            // code in its colors is made for the ground that it is on, so both stay
}

export function withoutGround<T extends XmlElement>(root: T, { isOffice = false, keepsCode = false }: GroundOptions = {}): T {
  const styles = new Styles(root, DEFAULTS), all: Letters[] = [], known = new Map<string, Letters>();
  let code = 0;
  const count = (styled: Styled, ground: Rgb, isInCell: boolean): void => {
    const own = rgbOf(styled.own['background-color']), isCell = own ? CELL.test(styled.element.name) : isInCell, behind = own ?? ground, text = rgbOf(styled.style.color), key = `${text} ${behind} ${isCell}`;
    for (const node of styled.element.children) {
      if (isElement(node)) { if (!HIDDEN.test(node.name)) count(styles.of(node, styled), isCaption(node) ? ground : behind, isCell); continue; }
      const size = typeof node === 'string' ? node.replace(/\s+/g, '').length : 0;
      if (!size) continue;
      let letters = known.get(key);
      if (!letters) { known.set(key, (letters = { text, ground: behind, isInCell: isCell, count: 0 })); all.push(letters); }
      letters.count += size;
      if (isFixed(styled.style['font-family'])) code += size;
    }
  };
  count(styles.of(root), undefined, false);

  const ground = mostOf('ground', all.filter(({ isInCell }) => !isInCell)), isDark = ground !== undefined && lightOf(ground) < 0.2;
  const usual = mostOf('text', all.filter((letters) => letters.ground === ground)), isPlain = usual !== undefined && (isOffice ? usual === '000000' : isGray(usual) && contrast(usual, ground ?? WHITE) >= CLEAR);
  if (keepsCode && isDark && known.size > 1 && code > totalOf(all) / 2) return root;
  if (!ground && !isPlain) return root;
  // What is clearer still than most of the text, as headings are often, is no color either.
  const plain = isPlain && !isOffice ? contrast(usual, ground ?? WHITE) : Infinity;
  const goes = (text: Rgb): boolean =>
    text !== undefined && ((isPlain && text === usual) || (isGray(text) && contrast(text, ground ?? WHITE) > plain) || (isDark && contrast(text, WHITE) < FAINT));

  // What has a ground of its own has the color that can be read there.
  const change = (styled: Styled, isOnPage: boolean): XmlElement => {
    const { element, own } = styled, behind = rgbOf(own['background-color']), isOn = behind ? behind === ground : isOnPage, said: string[] = [];
    if (behind && isOn) said.push('background-color:transparent!important');
    if ((own.color !== undefined || isCaption(element)) && isOn && goes(rgbOf(styled.style.color))) said.push(`color:${element.name === 'a' ? LINK : 'windowtext'}!important`);
    else if (behind && !isOn && own.color === undefined && goes(rgbOf(styled.style.color))) said.push(`color:${styled.style.color}`);
    const children = element.children.map((node) => (isElement(node) && !HIDDEN.test(node.name) ? change(styles.of(node, styled), isCaption(node) ? isOnPage : isOn) : node));
    return { ...element, children, ...(said.length && { attributes: { ...element.attributes, style: [element.attributes.style, ...said].filter(Boolean).join(';') } }) };
  };
  return change(styles.of(root), !isDark) as T; // what says no ground is on paper
}

const isCaption = (element: XmlElement): boolean => element.name === 'caption'; // which stands outside of its table's ground
const totalOf = (all: readonly Letters[]): number => all.reduce((sum, { count }) => sum + count, 0);
// What most of the letters have.
function mostOf(key: 'text' | 'ground', all: readonly Letters[]): Rgb {
  const sums = new Map<Rgb, number>();
  for (const letters of all) sums.set(letters[key], (sums.get(letters[key]) ?? 0) + letters.count);
  return [...sums].reduce<readonly [Rgb, number]>((best, one) => (one[1] > best[1] ? one : best), [undefined, 0])[0];
}

const rgbOf = (text: string | undefined): Rgb => { const color = cssColor(text); return color && 'rgb' in color && !color.changes ? color.rgb : undefined; };
const channelsOf = (rgb: string): [number, number, number] => [0, 2, 4].map((at) => Number.parseInt(rgb.slice(at, at + 2), 16)) as [number, number, number];
const lightOf = (rgb: string): number => luminance([...channelsOf(rgb), 1]);
const contrast = (one: string, other: string): number => { const [a, b] = [lightOf(one), lightOf(other)]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
const isGray = (rgb: string): boolean => { const channels = channelsOf(rgb); return Math.max(...channels) - Math.min(...channels) <= 40; };
const isFixed = (family: string | undefined): boolean => family !== undefined && (/\bmono(?:space)?\b|menlo|monaco|consolas|courier/i.test(family) || cssFonts(family).includes('Courier New'));
