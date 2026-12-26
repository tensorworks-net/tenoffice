// Word on the web copies pages that look right, with the lists taken apart: every item is in one of its own. What it knows
// about them is in attributes beside that, as pairs of the numbers that it has for its properties.
import { entryOf } from '../../core/entries.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { textContent, type XmlElement } from '../../core/package/xml.ts';
import type { ListLevel } from '../model.ts';
import { formatOfNumber } from '../rtf/values.ts';
import type { Mutable } from './look.ts';

// Lengths are in twips.
const LINE_RULE = '201341983', IS_BULLET = '335552541', LEVEL = '335559683', INDENT = '335559685', BEFORE = '335559738', AFTER = '335559739', LINE = '335559740', HANGING = '335559991', FONT = '469769226', SIGNS = '469769242', ALIGN = '469777803', TEXT = '469777804';
const BEFORE_AUTO = '134233117', AFTER_AUTO = '134233118';

type Known = Readonly<Record<string, unknown>>;
function parse(text: string | undefined): Known | undefined {
  if (!text?.startsWith('{')) return undefined;
  try { return JSON.parse(text) as Known; } catch { return undefined; } // it begins with a brace, so it is an object
}
const numberIn = (known: Known, key: string): number | undefined => { const value = entryOf(known, key); return typeof value === 'number' && Number.isFinite(value) ? value : undefined; };

export interface WebItem {
  readonly list: string;
  readonly level: number;
  readonly look: ListLevel;
  readonly position: number;               // of the item in its list, from 1
}

export function webItem({ attributes }: XmlElement): WebItem | undefined {
  const list = attributes['data-listid'], signed = attributes['data-leveltext'], known = parse(attributes['data-list-defn-props']) ?? (signed !== undefined && { [IS_BULLET]: /%\d/.test(signed) ? 0 : 1 });
  if (!list || !known) return undefined;
  const level = Math.min(8, Math.max(0, numberIn(known, LEVEL) ?? Number.parseInt(attributes['data-aria-level'] ?? '1', 10) - 1)) || 0, isBullet = known[IS_BULLET] === 1, signs = known[SIGNS], font = known[FONT], align = known[ALIGN];
  const format = isBullet ? 'bullet' : formatOfNumber(Array.isArray(signs) ? Number(signs[1]) : 0), text = String(known[TEXT] ?? attributes['data-leveltext'] ?? (isBullet ? '\u2022' : `%${level + 1}.`));
  return {
    list, level, position: Number.parseInt(attributes['data-aria-posinset'] ?? '1', 10) || 1,
    look: {
      start: 1, format, text, ...(align === 'right' ? { align: 'end' } : align === 'center' ? { align } : {}),
      paragraph: { indentStart: (numberIn(known, INDENT) ?? 720 * (level + 1)) / 20, indentFirst: -(numberIn(known, HANGING) ?? 360) / 20 },
      ...(isBullet && typeof font === 'string' && font && { character: { font: { latin: font, other: font } } }),
    },
  };
}

// The mark at the end of a paragraph is a blank there, and knows the spacing, of which the page only has the look.
export const isWebMark = (element: XmlElement): boolean => element.attributes['data-ccp-props'] !== undefined && !/[^\s\u00a0]/.test(textContent(element));

export function webParagraph(element: XmlElement): ParagraphProps | undefined {
  const mark = element.children.findLast((node) => typeof node === 'object' && 'name' in node && isWebMark(node)) as XmlElement | undefined, known = parse(mark?.attributes['data-ccp-props']);
  if (!known) return undefined;
  const props: Mutable<ParagraphProps> = {}, line = numberIn(known, LINE), rule = numberIn(known, LINE_RULE) ?? 0;
  props.spaceBefore = known[BEFORE_AUTO] === true ? 'auto' : (numberIn(known, BEFORE) ?? 0) / 20;
  props.spaceAfter = known[AFTER_AUTO] === true ? 'auto' : (numberIn(known, AFTER) ?? 0) / 20;
  if (line && line > 0) props.lineSpacing = rule === 0 ? { multiple: line / 240 } : rule === 1 ? { atLeast: line / 20 } : { exactly: line / 20 };
  return props;
}
