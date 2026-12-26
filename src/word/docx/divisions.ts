// The boxes of a web page that was pasted into Word (w:divs of the web settings, §17.15.2): paragraphs name theirs with w:divId, and
// Word indents and frames them by it. Here each paragraph has that itself from then on, in the words of its own properties, for a
// program that knows of paragraphs only. What is said of tables in such a box is not looked at, and stays as it is.
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/paragraph.ts';
import { measure, readBorder } from './values.ts';

interface Division {
  readonly start: number;
  readonly end: number;
  readonly above: number;
  readonly below: number;
  readonly lines?: Lines;
}
type Lines = Pick<ParagraphProps, 'borderTop' | 'borderBottom' | 'borderStart' | 'borderEnd'>;

const NAMED = /<w:divId w:val="([^"]*)"\/>/;
const SIDES = [['w:top', 'borderTop'], ['w:left', 'borderStart'], ['w:bottom', 'borderBottom'], ['w:right', 'borderEnd']] as const;

const nameOf = (block: Block | undefined): string | undefined => (block && isParagraph(block) ? block.props.extra && NAMED.exec(block.props.extra)?.[1] : undefined);

// `load`: the root of the web settings, which are often long and mostly not needed.
export function withDivisions(document: WordDocument, load: () => XmlElement | undefined): WordDocument {
  const { body } = document, names = body.blocks.map(nameOf);
  const known = names.some((name) => name !== undefined) ? readDivisions(child(load(), 'w:divs')) : undefined;
  if (!known?.size) return document;
  const seen = new Set<Division>();        // Word draws the upper and the lower line of one only where it is for the first time
  let framed: Lines | undefined;
  const around = names.map((name) => known.get(name ?? '') ?? []), blocks = body.blocks.map((block, i) => {
    const own = around[i]!;
    if (!own.length || !isParagraph(block)) return block;
    const starting = own.filter((division) => !around[i - 1]?.includes(division)), ending = own.filter((division) => !around[i + 1]?.includes(division));
    const inner = own.findLast(({ lines }) => lines);
    if (inner && starting.includes(inner)) {
      framed = seen.has(inner) ? { ...inner.lines, borderTop: undefined, borderBottom: undefined } : inner.lines;
      seen.add(inner);
    }
    const { props } = resolveParagraph(document, block.props), { indentStartChars: _, indentEndChars: _1, ...rest } = block.props, extra = block.props.extra!.replace(NAMED, '');
    const sum = (of: (division: Division) => number): number => own.reduce((sum, division) => sum + of(division), 0);
    const spaced = (key: 'spaceBefore' | 'spaceAfter', by: number): ParagraphProps => (typeof props[key] === 'number' && props[key] >= by || !by || props[key] === 'auto' ? {} : { [key]: by });
    const result: ParagraphProps = {
      ...rest, indentStart: (props.indentStart ?? 0) + sum(({ start }) => start), indentEnd: (props.indentEnd ?? 0) + sum(({ end }) => end),
      ...spaced('spaceBefore', Math.max(0, ...starting.map(({ above }) => above))), ...spaced('spaceAfter', Math.max(0, ...ending.map(({ below }) => below))),
      ...(inner && framed), extra,
    };
    return { ...block, props: Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined && value !== '')) };
  });
  return { ...document, body: { ...body, blocks } };
}

// Those that can be seen, by the names of those in them: from the outermost to the one of that name.
function readDivisions(list: XmlElement | undefined, around: readonly Division[] = [], result = new Map<string, readonly Division[]>()): ReadonlyMap<string, readonly Division[]> {
  for (const element of elements(list, 'w:div')) {
    const at = (name: string): number => measure(child(element, name)?.attributes['w:val']) ?? 0, border = child(element, 'w:divBdr');
    const lines = Object.fromEntries(SIDES.flatMap(([side, key]) => {
      const line = child(border, side), read = line && readBorder(line);
      return read && read.style !== 'none' ? [[key, read]] : [];
    }));
    const division: Division = { start: at('w:marLeft'), end: at('w:marRight'), above: at('w:marTop'), below: at('w:marBottom'), ...(Object.keys(lines).length && { lines }) };
    const isSeen = division.lines !== undefined || division.start || division.end || division.above || division.below, all = isSeen ? [...around, division] : around;
    if (all.length) result.set(element.attributes['w:id'] ?? '', all);
    readDivisions(child(element, 'w:divsChild'), all, result);
  }
  return result;
}
