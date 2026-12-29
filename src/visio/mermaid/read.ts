// The flowcharts of Mermaid (`graph` and `flowchart`), read from their text: nodes, the links between them, and the subgraphs that they
// are in. Classes and clicks are left out, and of styles there is what fills a node and what it is drawn with.
import { entryOf } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';

export type NodeShape = 'rectangle' | 'rounded' | 'stadium' | 'subroutine' | 'cylinder' | 'circle' | 'ellipse' | 'diamond' | 'hexagon' | 'leaning' | 'trapezoid';
export interface FlowNode { readonly id: string; readonly label: string; readonly shape: NodeShape; readonly fill?: string; readonly stroke?: string } // colors: 'RRGGBB'
export interface FlowLink { readonly from: string; readonly to: string; readonly label: string; readonly dashed: boolean; readonly thick: boolean; readonly hidden: boolean; readonly startArrow: boolean; readonly endArrow: boolean }
export interface FlowGroup { readonly id: string; readonly title: string; readonly members: readonly string[]; readonly parent?: string; readonly direction?: Direction }
type Direction = 'down' | 'up' | 'right' | 'left';
export interface Flowchart {
  readonly direction: Direction;
  readonly nodes: readonly FlowNode[];
  readonly links: readonly FlowLink[];
  readonly groups: readonly FlowGroup[];   // those that are outside of others first
}

const MOST = 2000;                         // nodes: nobody writes more than that by hand
const DIRECTIONS: Readonly<Record<string, Flowchart['direction']>> = { TD: 'down', TB: 'down', BT: 'up', LR: 'right', RL: 'left' };
// What stands around a label, the longest first.
const BRACKETS: readonly (readonly [string, string, NodeShape])[] = [
  ['(((', ')))', 'circle'], ['([', '])', 'stadium'], ['[[', ']]', 'subroutine'], ['[(', ')]', 'cylinder'], ['((', '))', 'circle'], ['{{', '}}', 'hexagon'], ['[/', '/]', 'leaning'], ['[\\', '\\]', 'leaning'], ['[/', '\\]', 'trapezoid'], ['[\\', '/]', 'trapezoid'],
  ['>', ']', 'rectangle'], ['[', ']', 'rectangle'], ['(', ')', 'rounded'], ['{', '}', 'diamond'],
];
// The names in `A@{ shape: … }`.
const NAMED = new Map<string, NodeShape>(Object.entries({
  rounded: 'rounded event', stadium: 'stadium pill terminal', subroutine: 'subproc fr-rect subroutine subprocess framed-rectangle', cylinder: 'cyl cylinder database db', circle: 'circle circ dbl-circ double-circle sm-circ start small-circle', ellipse: 'ellipse oval',
  diamond: 'diam diamond decision question', hexagon: 'hex hexagon prepare', leaning: 'lean-r lean-l lean-right lean-left in-out out-in', trapezoid: 'trap-b trap-t trapezoid priority manual',
}).flatMap(([shape, names]) => names.split(' ').map((name) => [name, shape as NodeShape] as const)));

function labelOf(text: string): string {
  let label = text.trim();
  if (label.length > 1 && label.startsWith('"') && label.endsWith('"')) label = label.slice(1, -1);
  if (label.length > 1 && label.startsWith('`') && label.endsWith('`')) label = label.slice(1, -1).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
  return label.replace(/<br\s*\/?>/gi, '\n').replace(/\\n/g, '\n').replace(/#quot;/g, '"').replace(/#(\d{1,7});/g, (whole, code: string) => (Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : whole))
    .replace(/<\/?[a-z][^>]*>/gi, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').split('\n').map((line) => line.trim()).join('\n').trim();
}

// Lines, and what stands between semicolons in them.
function statementsOf(text: string): string[] {
  const statements: string[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).map((one) => one.split('%%', 1)[0]!)) {
    let isQuoted = false, from = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') isQuoted = !isQuoted;
      else if (line[i] === ';' && !isQuoted) { statements.push(line.slice(from, i)); from = i + 1; }
    }
    statements.push(line.slice(from));
  }
  return statements.map((statement) => statement.trim()).filter(Boolean);
}

// `-- words -->`, and `-->|words|`.
const WITHIN = /\s*([<ox])?(--|==|-\.)(?![->=.])\s*(.+?)\s*(-{2,}>|-{3,}|={2,}>|={3,}|\.-+>|\.-+)(?:([ox])(?=\s|$))?/y, PLAIN = /\s*([<ox])?(-{2,}|={2,}|-?\.+-|~{3,})(?:(>)|([ox])(?=\s|$))?(?:\s*\|([^|]*)\|)?/y;
type Line = Omit<FlowLink, 'from' | 'to'>;
function linkAt(text: string, at: number): { readonly end: number; readonly link: Line } | undefined {
  const lineOf = (body: string, label: string, startArrow: boolean, endArrow: boolean): Line => ({ label: labelOf(label), dashed: body.includes('.'), thick: body.includes('='), hidden: body.startsWith('~'), startArrow, endArrow });
  WITHIN.lastIndex = PLAIN.lastIndex = at;
  const within = WITHIN.exec(text);
  if (within) return { end: WITHIN.lastIndex, link: lineOf(within[2]! + within[4]!, within[3]!, within[1] !== undefined, within[4]!.endsWith('>') || within[5] !== undefined) };
  const plain = PLAIN.exec(text);
  return plain ? { end: PLAIN.lastIndex, link: lineOf(plain[2]!, plain[5] ?? '', plain[1] !== undefined, plain[3] !== undefined || plain[4] !== undefined) } : undefined;
}

const ID = /\s*([\p{L}\p{N}_][\p{L}\p{N}_$]*(?:-(?![-.>=])[\p{L}\p{N}_$]+)*)/uy, CLASS = /:::[\w-]+/y, AND = /\s*&\s*/y;
function nodeAt(text: string, at: number): { readonly id: string; readonly label?: string; readonly shape?: NodeShape; readonly end: number } | undefined {
  ID.lastIndex = at;
  const id = ID.exec(text)?.[1];
  if (id === undefined) return undefined;
  let end = ID.lastIndex, label: string | undefined, shape: NodeShape | undefined;
  for (const [open, close, kind] of BRACKETS) {
    if (!text.startsWith(open, end)) continue;
    const from = end + open.length, quote = text[from] === '"' ? text.indexOf('"', from + 1) : -1, stop = text.indexOf(close, quote < 0 ? from : quote + 1); // there may be brackets between quotation marks
    if (stop < 0) continue;
    [label, shape, end] = [labelOf(text.slice(from, stop)), kind, stop + close.length];
    break;
  }
  if (!shape && text.startsWith('@{', end)) {
    const stop = text.indexOf('}', end), body = text.slice(end + 2, stop < 0 ? undefined : stop), kind = /shape\s*:\s*([\w-]+)/.exec(body)?.[1], said = /label\s*:\s*"([^"]*)"/.exec(body)?.[1];
    if (kind !== undefined) shape = NAMED.get(kind) ?? 'rectangle';
    if (said !== undefined) label = labelOf(said);
    end = stop < 0 ? text.length : stop + 1;
  }
  CLASS.lastIndex = end;
  if (CLASS.test(text)) end = CLASS.lastIndex;
  return { id, ...(label !== undefined && { label }), ...(shape && { shape }), end };
}

const colorIn = (style: string, name: string): string | undefined => {
  const color = new RegExp(`(?:^|,)\\s*${name}\\s*:\\s*#([0-9a-f]{6}|[0-9a-f]{3})\\b`, 'i').exec(style)?.[1]?.toUpperCase();
  return color?.length === 3 ? [...color].map((digit) => digit + digit).join('') : color;
};

const HEAD = /^(graph|flowchart)(?:-elk)?(?:\s+(TD|TB|BT|LR|RL))?(?![\p{L}\p{N}_-])/iu;
export const isMermaid = (text: string): boolean => HEAD.test(statementsOf(unfenced(text).slice(0, 5000))[0] ?? '');
// As it stands in Markdown, too.
const unfenced = (text: string): string => /```(?:mermaid)?[^\S\n]*\n([\s\S]*?)\n[^\S\n]*```/.exec(text)?.[1] ?? text.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, '');

export function readMermaid(text: string): Flowchart {
  const [first = '', ...rest] = statementsOf(unfenced(text)), head = HEAD.exec(first);
  if (!head) throw new DocumentError('unsupported', first ? `Only flowcharts can be read, and this is another diagram: ${first.split(/\s/)[0]!.slice(0, 40)}` : 'There is no diagram in this text');
  const nodes = new Map<string, FlowNode>(), groups = new Map<string, { readonly id: string; readonly title: string; readonly members: string[]; readonly parent?: string; direction?: Direction }>(), links: FlowLink[] = [], open: { readonly id: string; readonly members: string[]; direction?: Direction }[] = [], homes = new Set<string>();
  const mention = ({ id, label, shape }: NonNullable<ReturnType<typeof nodeAt>>): void => {
    const known = nodes.get(id), group = open.at(-1);
    if (group && !homes.has(id) && !groups.has(id)) { homes.add(id); group.members.push(id); } // what is said in a group is in it, also if it was said before
    if (known) { if (shape) nodes.set(id, { ...known, label: label ?? known.label, shape }); return; }
    if (groups.has(id)) return;
    if (nodes.size >= MOST) throw new DocumentError('unsupported', 'This diagram is too large');
    nodes.set(id, { id, label: label ?? id, shape: shape ?? 'rectangle' });
  };
  const after = first.slice(head[0].length).trim();
  for (const statement of after ? [after, ...rest] : rest) {
    const named = /^subgraph\b\s*(.*)$/i.exec(statement)?.[1]?.trim();
    if (named !== undefined) {
      const titled = /^([\p{L}\p{N}_-]+)\s*\[(.*)\]$/u.exec(named), wanted = titled?.[1] ?? (/^[\p{L}\p{N}_-]+$/u.test(named) ? named : ''), id = wanted && !groups.has(wanted) && !nodes.has(wanted) ? wanted : `group ${groups.size + 1}`, parent = open.at(-1)?.id;
      if (groups.size >= MOST) throw new DocumentError('unsupported', 'This diagram is too large');
      const group = { id, title: labelOf(titled?.[2] ?? named), members: [], ...(parent !== undefined && { parent }) };
      groups.set(id, group);
      open.at(-1)?.members.push(id);
      open.push(group);
      continue;
    }
    if (/^end$/i.test(statement)) { open.pop(); continue; }
    const [, styled, style = ''] = /^style\s+([\p{L}\p{N}_-]+)\s+(.*)$/iu.exec(statement) ?? [];
    if (styled !== undefined) {
      const node = nodes.get(styled), fill = colorIn(style, 'fill'), stroke = colorIn(style, 'stroke');
      if (node) nodes.set(styled, { ...node, ...(fill && { fill }), ...(stroke && { stroke }) });
      continue;
    }
    const way = entryOf(DIRECTIONS, /^direction\s+(TD|TB|BT|LR|RL)$/i.exec(statement)?.[1]?.toUpperCase() ?? ''), within = open.at(-1);
    if (way && within) { within.direction = way; continue; }
    if (/^(direction|classDef|class|linkStyle|click|accTitle|accDescr|title)\b/i.test(statement)) continue;
    chainOf(statement, mention, (link) => { links.push(link); if (links.length > 2 * MOST) throw new DocumentError('unsupported', 'This diagram is too large'); });
  }
  if (!nodes.size && !groups.size) throw new DocumentError('unsupported', 'There is nothing in this flowchart');
  return { direction: entryOf(DIRECTIONS, head[2]?.toUpperCase() ?? 'TD')!, nodes: [...nodes.values()], links, groups: [...groups.values()] };
}

// Nodes, several of them with `&` between, then a link, then nodes again.
function chainOf(statement: string, mention: (node: NonNullable<ReturnType<typeof nodeAt>>) => void, add: (link: FlowLink) => void): void {
  let at = 0, before: readonly string[] = [], line: Line | undefined;
  while (at < statement.length) {
    const ids: string[] = [];
    for (let node = nodeAt(statement, at); node; node = nodeAt(statement, at)) {
      mention(node);
      ids.push(node.id);
      at = AND.lastIndex = node.end;
      if (!AND.test(statement)) break;
      at = AND.lastIndex;
    }
    if (line) for (const from of before) for (const to of ids) add({ from, to, ...line });
    const next = ids.length ? linkAt(statement, at) : undefined;
    if (!next) return;
    [before, line, at] = [ids, next.link, next.end];
  }
}
