// Form controls: buttons, check boxes, lists and fields to fill in. A `draw:control` only says where one is. What it is and
// what it holds is under the `office:forms` of its text, sheet or page. We keep both, and show it as a shape that looks like it.
import type { Shape } from '../drawing/model.ts';
import { entryOf } from '../entries.ts';
import { child, elements, textContent, type XmlElement } from '../package/xml.ts';
import type { CharacterProps } from '../text/properties.ts';
import { paragraph, run, type Paragraph } from '../text/text.ts';
import { readBorders } from './borders.ts';
import { readCharacter } from './character.ts';
import type { OdfInput } from './context.ts';
import { characterReader } from './text.ts';
import { color, integer } from './values.ts';

export type Controls = (id: string) => XmlElement | undefined;

// Those of a text, a sheet or a page.
export function controlsIn(owner: XmlElement | undefined): Controls {
  let known: Map<string, XmlElement> | undefined;
  return (id) => {
    if (!known) {
      known = new Map();
      const waiting = [...elements(owner, 'office:forms')];
      for (let element = waiting.pop(); element; element = waiting.pop()) {
        const own = element.attributes['xml:id'] ?? element.attributes['form:id'];
        if (own !== undefined) known.set(own, element);
        if (element.name !== 'form:properties') for (const inner of elements(element)) waiting.push(inner);
      }
    }
    return known.get(id);
  };
}

const PLAIN: CharacterProps = { font: { latin: 'Tahoma' }, size: 8 }; // LibreOffice's, for those that say nothing
const BLACK = { rgb: '000000' }, WHITE = { rgb: 'FFFFFF' }, FACE = { rgb: 'C0C0C0' }, EDGE = { rgb: '7F7F7F' };
const CHOSEN: CharacterProps = { color: WHITE, shading: { fill: BLACK } };
const INSET = 2, THIN = 0.5;
const ANCHORS: Readonly<Record<string, 'top' | 'center' | 'bottom'>> = { top: 'top', middle: 'center', bottom: 'bottom' };

const labelOf = ({ attributes }: XmlElement): string => attributes['form:label'] ?? '';
const valueOf = ({ attributes }: XmlElement): string => attributes['form:current-value'] ?? '';
const isChosen = ({ attributes }: XmlElement): boolean => (attributes['form:current-selected'] ?? attributes['form:selected']) === 'true';
const MARKS: Readonly<Record<string, string>> = { checked: '☒', unchecked: '☐', unknown: '▣' };
const markOf = ({ attributes }: XmlElement): string => entryOf(MARKS, attributes['form:current-state'] ?? attributes['form:state'] ?? '') ?? '☐';
// A time is a duration there: 'PT10H20M'.
const clockOf = (time: string): string => time.replace(/^PT(\d+)H(\d+)M.*$/, (_, hours: string, minutes: string) => `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}`);

const propertyOf = (control: XmlElement, name: string): string | undefined =>
  [...elements(child(control, 'form:properties'), 'form:property')].find(({ attributes }) => attributes['form:property-name'] === name)?.attributes['office:value'];

// What is written on one, a paragraph for each line.
function wordsOf(control: XmlElement): readonly Paragraph[] {
  const { name, attributes } = control;
  if (name === 'form:listbox') {
    const options = [...elements(control, 'form:option')];
    if (attributes['form:dropdown'] !== 'true') return options.map((option) => line(labelOf(option), isChosen(option) ? CHOSEN : undefined));
    return [line(options.filter(isChosen).map(labelOf)[0] ?? '')];
  }
  if (name === 'form:checkbox') return [line(`${markOf(control)} ${labelOf(control)}`)];
  if (name === 'form:radio') return [line(`${isChosen(control) ? '◉' : '○'} ${labelOf(control)}`)];
  if (name === 'form:password') return [line((attributes['form:echo-char'] ?? '*').repeat(valueOf(control).length))];
  if (name === 'form:number') return [line(valueOf(control) && Number(valueOf(control)).toFixed(Math.min(Math.max(integer(propertyOf(control, 'DecimalAccuracy')) ?? 2, 0), 20)))];
  if (name === 'form:time') return [line(clockOf(valueOf(control)))];
  const own = [...elements(control, 'text:p')];
  return own.length ? own.map((one) => line(textContent(one))) : (labelOf(control) || valueOf(control)).split('\n').map((text) => line(text));
}
const line = (text: string, props?: CharacterProps): Paragraph => paragraph(text ? [run(text, props)] : []);

const FIELDS: ReadonlySet<string> = new Set(['listbox', 'combobox', 'text', 'textarea', 'password', 'formatted-text', 'number', 'date', 'time', 'file', 'grid', 'value-range'].map((name) => `form:${name}`));
const FROM_THE_TOP: ReadonlySet<string> = new Set(['form:textarea', 'form:frame', 'form:grid', 'form:checkbox', 'form:radio', 'form:fixed-text']);

export function shownAs(control: XmlElement, { attributes }: XmlElement, input: OdfInput): Omit<Shape, 'id'> {
  const { styles } = input, { name } = control, isField = FIELDS.has(name), isButton = name === 'form:button';
  const look = styles.attributes(styles.find('graphic', attributes['draw:style-name']), 'style:graphic-properties'), border = readBorders(look).top;
  const { extra: _, ...own } = readCharacter(styles.merged(styles.find('paragraph', attributes['draw:text-style-name']), 'style:text-properties'), characterReader(input, undefined, false));
  const picture = input.media.add(input.file, control.attributes['form:image-data']);
  const fill = color(look['fo:background-color']) ?? (isButton ? FACE : isField ? WHITE : undefined), edge = isButton || name === 'form:frame' ? EDGE : BLACK, hasEdge = isButton || name === 'form:frame' || (isField && border?.style !== 'none');
  const isList = name === 'form:listbox' && control.attributes['form:dropdown'] !== 'true', align = isButton ? 'center' : 'left';
  return {
    type: 'shape', geometry: { preset: 'rect' }, fill: picture !== undefined ? { type: 'image', media: picture } : fill ? { type: 'solid', color: fill } : { type: 'none' },
    line: hasEdge ? { fill: { type: 'solid', color: (isField && border?.color) || edge }, width: (isField && border?.width) || THIN } : { fill: { type: 'none' } },
    text: { blocks: wordsOf(control).map(({ content, mark }) => ({
      type: 'paragraph', props: { align, spaceBefore: 0, spaceAfter: 0 }, mark: { ...PLAIN, ...own, ...mark }, content: content.map((inline) => ({ ...inline, props: { ...PLAIN, ...own, ...inline.props } })),
    })) },
    body: { insetLeft: isField ? INSET : 0, insetRight: isField ? INSET : 0, insetTop: 0, insetBottom: 0, anchor: entryOf(ANCHORS, look['draw:textarea-vertical-align'] ?? '') ?? (isList || FROM_THE_TOP.has(name) ? 'top' : 'center'), wrap: !isField || name === 'form:textarea', verticalOverflow: 'clip', fit: { type: 'none' } },
  };
}
