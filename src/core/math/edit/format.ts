// How letters in an equation look, and an equation in its two forms: built, or as the line of text it is typed as.
import { setEntry } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { elements, xml, type XmlElement } from '../../package/xml.ts';
import { selectedRange } from '../caret.ts';
import { fromLinear } from '../linear/read.ts';
import { toLinear } from '../linear/write.ts';
import { isTracked, propertiesIn } from '../look.ts';
import { isStructure, nodesIn, partsOf, rowLength, withPart, withRow, type LetterScript, type LetterStyle, type MathNode, type MathRun, type Row } from '../model.ts';
import { controlOf, joined } from '../omml.ts';
import { caret, rowOf, slice, type MathChange, type MathState } from './rows.ts';

export interface MathFormatting {
  readonly style?: LetterStyle;
  readonly script?: LetterScript;
  readonly normal?: boolean;
  readonly color?: string;                 // RRGGBB
  readonly size?: number;                  // points
}
type Change = { readonly [K in keyof MathFormatting]?: MathFormatting[K] | null }; // null: as it is without

const mapRuns = (row: Row, run: (node: MathRun) => MathRun, control: (element: XmlElement | undefined) => XmlElement | undefined): Row => row.map((node): MathNode => {
  if (node.type === 'run') return run(node);
  if (!isStructure(node)) return node;
  const own = control(node.control), inner = partsOf(node).reduce((structure, part, i) => withPart(structure, i, mapRuns(part, run, control)), node);
  if (own === node.control) return inner;
  const { control: _, ...rest } = inner;
  return own ? { ...rest, control: own } : rest;
});

// For the letters in what is selected, and all that is in it. Without a selection it is for the whole equation.
export const formatMath = (change: Change): MathChange => (state) => {
  const { style, script, normal, color, size } = change, looks = color !== undefined || size !== undefined;
  const run = (node: MathRun): MathRun => {
    const next: Record<string, unknown> = { ...node };
    for (const [key, value] of Object.entries({ style, script, normal })) {
      if (value === null || value === false) delete next[key];
      else if (value !== undefined) setEntry(next, key, value);
    }
    if (normal) delete next.style, delete next.script;
    if (looks) {
      const look = changedLook(node.look, change);
      if (look) next.look = look;
      else delete next.look;
    }
    return next as unknown as MathRun;
  };
  const control = (element: XmlElement | undefined): XmlElement | undefined => {
    if (!looks) return element;
    const [tracked] = elements(element);
    if (tracked && isTracked(tracked)) return { ...element!, children: [{ ...tracked, children: control(tracked)?.children ?? [] }] };
    const look = changedLook(propertiesIn(element), change);
    return look ? controlOf(look) : undefined;
  };
  const { row, start, end } = selectedRange(state.selection), own = rowOf(state, { row });
  if (start === end) return { ...state, equation: { ...state.equation, lines: state.equation.lines.map((line) => joined(mapRuns(line, run, control))) } };
  const changed = joined([...slice(own, 0, start), ...mapRuns(slice(own, start, end), run, control), ...slice(own, end)]);
  return { ...state, equation: withRow(state.equation, row, changed) };
};

// The color and the size in a w:rPr or an a:rPr.
function changedLook(look: XmlElement | undefined, { color, size }: Change): XmlElement | undefined {
  if (look?.name === 'a:rPr') {
    const { sz: _, ...attributes } = look.attributes, fill = color ? xml('a:solidFill', null, xml('a:srgbClr', { val: color })) : undefined;
    const rest = [...elements(look)].filter(({ name }) => color === undefined || !/^a:(solid|grad|patt|blip|no|grp)Fill$/.test(name));
    return xml('a:rPr', { ...(size === undefined ? look.attributes : { ...attributes, ...(size && { sz: String(Math.round(size * 100)) }) }) }, fill, rest);
  }
  const half = size ? { 'w:val': String(Math.round(size * 2)) } : undefined;
  const rest = [...elements(look)].filter(({ name }) => !(name === 'w:color' && color !== undefined) && !(/^w:szC?s?$/.test(name) && size !== undefined));
  const children = [...rest, ...(color ? [xml('w:color', { 'w:val': color })] : []), ...(half ? [xml('w:sz', half), xml('w:szCs', half)] : [])];
  const place = ({ name }: XmlElement): number => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
  return children.length ? xml('w:rPr', null, children.toSorted((a, b) => place(a) - place(b))) : undefined;
}
// Of the schema, up to where the size goes.
const ORDER = ['w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps', 'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof',
  'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing', 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs'];

// What all letters of the selection have in common.
export function formattingAt(state: MathState): MathFormatting {
  const { row, start, end } = selectedRange(state.selection), own = rowOf(state, { row });
  const runs = [...nodesIn(start === end ? slice(own, Math.max(0, start - 1), Math.max(1, start)) : slice(own, start, end))].filter((node) => node.type === 'run');
  const shared = <K extends 'style' | 'script' | 'normal'>(key: K): Pick<MathRun, K> | undefined => {
    const [first] = runs;
    return first?.[key] !== undefined && runs.every((run) => equal(run[key], first[key])) ? { [key]: first[key] } as Pick<MathRun, K> : undefined;
  };
  return { ...shared('style'), ...shared('script'), ...shared('normal') };
}

// ---- the two forms ----

// All of it built from what is typed. (Word: Professional.)
export const buildUp: MathChange = (state) => {
  const build = (row: Row): Row => fromLinear(row.map((node) => (isStructure(node) ? partsOf(node).reduce((structure, part, i) => withPart(structure, i, build(part)), node) : node)));
  return whole(state, state.equation.lines.map(build));
};

// All of it as text in UnicodeMath.
export const buildDown: MathChange = (state) => whole(state, state.equation.lines.map((line) => {
  const [first] = [...nodesIn(line)].filter((node) => node.type === 'run'), text = toLinear(line).replaceAll('\n', '\v');
  return text ? [{ type: 'run', text, ...(first?.look && { look: first.look }) }] : [];
}));

function whole(state: MathState, lines: readonly Row[]): MathState {
  const line = Math.min(state.selection.focus.row[0] ?? 0, lines.length - 1);
  return equal(lines, state.equation.lines) ? state : { equation: { ...state.equation, lines }, selection: caret([line], rowLength(lines[line]!)) };
}
