// Boxes in layers, so that lines lead from one layer to a later one: what a flow chart looks like. After Sugiyama: lines that
// go round in circles are turned about, each box gets a layer, long lines get a place in every layer that they go through, the
// boxes of a layer are put into an order in which few lines cross, and then all get places where lines are straight. Here it
// goes down; `tidy.ts` turns it.
import { median, neighbors, sum, type Box, type Link, type Point, type Spacing } from './graph.ts';

const SWEEPS = 24, PATIENCE = 5, LANE = 8, TRACK = 9, MOST_TRACKS = 8; // points: how wide the place of a long line is, and lines that go across beside each other

export function layered(boxes: readonly Box[], links: readonly Link[], { between, layers: gap }: Spacing): readonly Point[] {
  const down = withoutCircles(boxes.length, links.filter(({ from, to }) => from !== to)), rank = ranked(boxes.length, down), graph = threaded(boxes, down, rank), order = untangled(graph);
  const xs = placed(graph, order, between), tops: number[] = [], highs = order.map((layer) => Math.max(0, ...layer.map((node) => boxes[node]?.height ?? 0)));
  let y = 0;
  for (const [i, high] of highs.entries()) { tops.push(y); y += high + roomAfter(graph, order, i, xs, gap); }
  return boxes.map(({ width, height }, i): Point => [xs[i]! - width / 2, tops[rank[i]!]! + (highs[rank[i]!]! - height) / 2]);
}

// ---- layers ----

// Those lines the other way about that would lead back to where one has come from.
interface Led extends Link { readonly isBack?: boolean }
function withoutCircles(count: number, links: readonly Link[]): readonly Led[] {
  const { into } = neighbors(count, links), state = new Uint8Array(count), outgoing = Map.groupBy(links, ({ from }) => from), turned = new Set<Link>();
  const visit = (start: number): void => {
    const way: { readonly node: number; readonly left: Link[] }[] = [];
    const enter = (node: number): void => { state[node] = 1; way.push({ node, left: [...outgoing.get(node) ?? []] }); };
    enter(start);
    for (let at = way.at(-1); at; at = way.at(-1)) {
      const next = at.left.shift();
      if (!next) { state[at.node] = 2; way.pop(); } else if (state[next.to] === 1) turned.add(next); else if (!state[next.to]) enter(next.to);
    }
  };
  for (let i = 0; i < count; i++) if (!into[i]!.length && !state[i]) visit(i);
  for (let i = 0; i < count; i++) if (!state[i]) visit(i);
  return links.map((link) => (turned.has(link) ? { ...link, from: link.to, to: link.from, begins: link.ends ?? 0, ends: link.begins ?? 0, isBack: true } : link));
}

// The number of the layer of each box: as early as can be, and then nearer to those that it has more lines to.
function ranked(count: number, links: readonly Link[]): readonly number[] {
  const { out, into } = neighbors(count, links), rank = new Array<number>(count).fill(0), open = into.map((all) => all.length), order = open.flatMap((left, i) => (left ? [] : [i]));
  for (const node of order) for (const next of out[node]!) { rank[next] = Math.max(rank[next]!, rank[node]! + 1); if (!--open[next]!) order.push(next); } // it grows as this goes on
  for (let turn = 0; turn < 8; turn++) {
    let moved = false;
    for (const node of turn % 2 ? order : order.toReversed()) {
      const from = into[node]!, to = out[node]!, least = from.length ? Math.max(...from.map((one) => rank[one]!)) + 1 : undefined, most = to.length ? Math.min(...to.map((one) => rank[one]!)) - 1 : undefined;
      const wanted = to.length > from.length ? most ?? least : from.length > to.length ? least ?? most : undefined;
      if (wanted !== undefined && wanted !== rank[node]) { rank[node] = wanted; moved = true; }
    }
    if (!moved) break;
  }
  const used = [...new Set(rank)].sort((a, b) => a - b), dense = new Map(used.map((one, i) => [one, i]));
  return rank.map((one) => dense.get(one)!);
}

// ---- the graph with a place for each line in every layer ----

interface Threaded {
  readonly widths: readonly number[];      // of the boxes, and after them of the places of lines
  readonly count: number;                  // of the boxes
  readonly rank: readonly number[];
  readonly up: readonly (readonly number[])[];   // what each is joined to in the layer before
  readonly down: readonly (readonly number[])[]; // and in the one after
  readonly above: readonly (readonly number[])[]; // the same without lines that lead back, for these say little about where a box should stand
  readonly below: readonly (readonly number[])[];
  readonly back: ReadonlySet<number>;      // places of lines that lead back
  readonly aside: (node: number, other: number) => number; // how far beside another one it stands straight above or below
  readonly labels: readonly number[];      // how much higher the room after each layer is for the texts of lines
}

function threaded(boxes: readonly Box[], links: readonly Led[], ranks: readonly number[]): Threaded {
  const widths = boxes.map(({ width }) => width), rank = [...ranks], up: number[][] = boxes.map(() => []), down: number[][] = boxes.map(() => []), above: number[][] = boxes.map(() => []), below: number[][] = boxes.map(() => []), labels = new Array<number>(Math.max(0, ...ranks) + 1).fill(0), back = new Set<number>(), asides = new Map<string, number>();
  const join = (a: number, b: number, isBack = false): void => { down[a]!.push(b); up[b]!.push(a); if (!isBack || a >= boxes.length) below[a]!.push(b); if (!isBack || b >= boxes.length) above[b]!.push(a); };
  for (const { from, to, label, isBack, begins = 0, ends = 0 } of links) {
    let last = from;
    const middle = Math.floor((rank[from]! + rank[to]!) / 2);
    for (let layer = rank[from]! + 1; layer < rank[to]!; layer++) {
      const lane = widths.push(LANE + (label && layer === middle ? label.width : 0)) - 1;
      rank.push(layer);
      if (isBack) back.add(lane);
      for (const side of [up, down, above, below]) side.push([]);
      join(last, lane, isBack);
      last = lane;
    }
    join(last, to, isBack);
    const first = down[from]!.at(-1)!, set = (node: number, other: number, by: number): void => { if (by) { asides.set(`${node} ${other}`, by); asides.set(`${other} ${node}`, -by); } };
    if (first === to) set(from, to, ends - begins); else { set(from, first, -begins); set(last, to, ends); }
    if (label && rank[to]! === rank[from]! + 1) labels[rank[from]!] = Math.max(labels[rank[from]!]!, label.height);
  }
  return { widths, count: boxes.length, rank, up, down, above, below, back, aside: (node, other) => (asides.size ? asides.get(`${node} ${other}`) ?? 0 : 0), labels };
}

// Lines that go across between two layers need one place each, one beside the other.
function roomAfter({ down, labels, aside: side }: Threaded, order: readonly (readonly number[])[], layer: number, xs: readonly number[], gap: number): number {
  const aside = order[layer]!.filter((node) => down[node]!.some((next) => Math.abs(xs[next]! + side(node, next) - xs[node]!) > 1)).length;
  return layer === order.length - 1 ? 0 : gap + Math.max(0, Math.min(MOST_TRACKS, aside) - 1) * TRACK + (labels[layer] ? labels[layer]! + TRACK : 0);
}

// ---- the order in a layer ----

function untangled(graph: Threaded): readonly (readonly number[])[] {
  const { rank, up, down } = graph, layers: number[][] = Array.from({ length: Math.max(-1, ...rank) + 1 }, () => []), seen = new Set<number>();
  // First as one comes to them, so that what hangs together stands together
  const visit = (start: number): void => { const open = [start]; for (let node = open.pop(); node !== undefined; node = open.pop()) if (!seen.has(node)) { seen.add(node); layers[rank[node]!]!.push(node); open.push(...down[node]!.toReversed()); } };
  for (const [node, before] of up.entries()) if (!before.length) visit(node);
  const at = new Float64Array(rank.length), number = (layer: readonly number[]): void => layer.forEach((node, i) => { at[node] = i; });
  layers.forEach(number);
  let best = layers.map((layer) => [...layer]), least = tangles(layers, down, at), idle = 0;
  for (let turn = 0; turn < SWEEPS && least && idle < PATIENCE; turn++) {
    const isDown = turn % 2 === 0, side = isDown ? up : down;
    for (let i = 1; i < layers.length; i++) {
      const index = isDown ? i : layers.length - 1 - i, layer = layers[index]!, isLate = turn % 4 > 1; // two that want the same place change it every other time
      const wants = new Map(layer.map((node) => [node, side[node]!.length ? sum(side[node]!.map((one) => at[one]!)) / side[node]!.length : undefined]));
      const free = layer.filter((node) => wants.get(node) !== undefined).sort((a, b) => wants.get(a)! - wants.get(b)! || (isLate ? at[b]! - at[a]! : at[a]! - at[b]!));
      let next = 0;
      layers[index] = layer.map((node) => (wants.get(node) === undefined ? node : free[next++]!));
      number(layers[index]);
    }
    exchange(layers, graph, at);
    const count = tangles(layers, down, at);
    if (count < least) [best, least, idle] = [layers.map((layer) => [...layer]), count, 0]; else idle++;
  }
  return best;
}

// Neighbors change places as long as fewer lines cross then.
function exchange(layers: number[][], { up, down }: Threaded, at: Float64Array): void {
  const crossed = (a: readonly number[], b: readonly number[]): number => { let count = 0; for (const one of a) for (const two of b) if (at[one]! > at[two]!) count++; return count; };
  for (let turn = 0, any = true; any && turn < 6; turn++) {
    any = false;
    for (const layer of layers) for (let i = 1; i < layer.length; i++) {
      const a = layer[i - 1]!, b = layer[i]!, now = crossed(up[a]!, up[b]!) + crossed(down[a]!, down[b]!);
      if (!now || crossed(up[b]!, up[a]!) + crossed(down[b]!, down[a]!) >= now) continue;
      layer[i - 1] = b; layer[i] = a; at[b] = i - 1; at[a] = i;
      any = true;
    }
  }
}

// How many lines cross: of each it is counted how many of those that begin further left end further right.
function tangles(layers: readonly (readonly number[])[], down: Threaded['down'], at: Float64Array): number {
  let count = 0;
  for (const [i, layer] of layers.entries()) {
    const tree = new Int32Array((layers[i + 1]?.length ?? 0) + 1); // sums of how many end up to a place
    let all = 0;
    for (const node of layer) {
      const ends = down[node]!.map((one) => at[one]! + 1);
      for (const end of ends) { count += all; for (let k = end; k > 0; k -= k & -k) count -= tree[k]!; }
      for (const end of ends) { all++; for (let k = end; k < tree.length; k += k & -k) tree[k] = tree[k]! + 1; }
    }
  }
  return count;
}

// ---- places in a layer ----

const STRONG = 6, WEAK = 0.05;             // how much a long line is worth that is to stay straight, and a box that nothing holds

// The middle of everything, across. First each layer goes by the one before, and then by the one after, and so on; in the end by
// both, where nothing is moved that is somewhere between what it is joined to: so what is straight stays so.
function placed(graph: Threaded, order: readonly (readonly number[])[], between: number): readonly number[] {
  const { widths, count, above, below, aside } = graph, isLane = (node: number): boolean => node >= count, xs = new Array<number>(widths.length).fill(0);
  // Of two that it is joined to, a box keeps to the long line: where that comes from or goes to is then straight, instead of close along what is beside it
  const led = (all: readonly number[], node: number): readonly number[] => { const long = all.filter((one) => isLane(one) && !graph.back.has(one)); return !isLane(node) && all.length === 2 && long.length === 1 ? long : all; };
  const up = above.map((all, i) => led(all.length || below[i]!.length ? all : graph.up[i]!, i)), down = below.map((all, i) => led(all.length || above[i]!.length ? all : graph.down[i]!, i));
  const apart = (a: number, b: number): number => (widths[a]! + widths[b]!) / 2 + (isLane(a) && isLane(b) ? LANE / 2 : isLane(a) || isLane(b) ? between * 0.6 : between);
  const put = (layer: readonly number[], want: (node: number) => { readonly at: number; readonly weight: number } | undefined): void => {
    const wants = layer.map((node) => want(node) ?? { at: xs[node]!, weight: WEAK });
    spread(layer, wants, apart).forEach((x, i) => { xs[layer[i]!] = x; });
  };
  for (const layer of order) spread(layer, layer.map(() => ({ at: 0, weight: 1 })), apart).forEach((x, i) => { xs[layer[i]!] = x; });
  // A line that goes on through a layer pulls more than one that ends there
  const pull = (node: number, others: readonly number[]): number => (graph.back.has(node) ? WEAK : isLane(node) ? (others.some(isLane) ? STRONG : 2) : 1);
  const by = (side: readonly (readonly number[])[]) => (node: number) => { const others = side[node]!; return others.length ? { at: median(others.map((one) => xs[one]! + aside(node, one))), weight: pull(node, others) } : undefined; };
  for (let turn = 0; turn < 4; turn++) {
    for (const layer of order) put(layer, by(up));
    for (const layer of order.toReversed()) put(layer, by(down));
  }
  const both = (isDown: boolean) => (node: number) => {
    // A long line is straight all along: each piece goes by the one before it
    const piece = isLane(node) && !graph.back.has(node) ? [...(isDown ? up : down)[node]!, ...(isDown ? down : up)[node]!].find(isLane) : undefined;
    if (piece !== undefined) return { at: xs[piece]!, weight: STRONG };
    const long = isLane(node) ? [] : [up[node]!, down[node]!].flatMap((side) => (side.length === 1 && isLane(side[0]!) && !graph.back.has(side[0]!) ? [xs[side[0]!]! + aside(node, side[0]!)] : []));
    if (long.length) return { at: sum(long) / long.length, weight: 2 };
    const all = [...up[node]!, ...down[node]!].map((one) => xs[one]! + aside(node, one)).sort((a, b) => a - b), half = all.length >> 1;
    if (!all.length) return undefined;
    const [low, high] = all.length % 2 ? [all[half]!, all[half]!] : [all[half - 1]!, all[half]!];
    // Between two that are below or above it both, in the middle; between one above and one below, where it is
    const isSplit = up[node]!.length === 1 && down[node]!.length === 1;
    return { at: isSplit ? Math.min(high, Math.max(low, xs[node]!)) : (low + high) / 2, weight: pull(node, [...up[node]!, ...down[node]!]) };
  };
  for (let turn = 0; turn < 6; turn++) for (const layer of turn % 2 ? order.toReversed() : order) put(layer, both(turn % 2 === 0));
  for (let turn = 0; turn < 4; turn++) { // and what is below comes along
    if (turn) for (const layer of order) put(layer, both(true));
    for (const layer of order) for (const node of layer) joinUp(node);
  }
  for (const layer of order) straighten(layer, up, down);
  for (const layer of order.toReversed()) straighten(layer, down, up);
  return xs;

  // Where a long line still has a little bend, all that stands in line above it moves, or all below.
  function joinUp(node: number): void {
    const one = up[node]!.length === 1 ? up[node]![0]! : undefined;
    if (one === undefined || (!isLane(node) && !isLane(one)) || graph.back.has(node) || graph.back.has(one)) return;
    const by = xs[one]! + aside(node, one) - xs[node]!;
    if (Math.abs(by) < 0.01 || Math.abs(by) > between) return;
    const columnFrom = (start: number, side: readonly (readonly number[])[]): number[] => {
      const all = [start];
      for (let last = start; ;) { const [next, ...more] = side[last]!; if (next === undefined || more.length || Math.abs(xs[next]! + aside(last, next) - xs[last]!) > 0.01) return all; all.push(last = next); }
    };
    const hasRoom = (column: readonly number[], off: number): boolean => column.every((each) => {
      const layer = order[graph.rank[each]!]!, i = layer.indexOf(each), before = layer[i - 1], after = layer[i + 1];
      return (before === undefined || xs[before]! + apart(before, each) <= xs[each]! + off + 0.01) && (after === undefined || xs[each]! + off + apart(each, after) <= xs[after]! + 0.01);
    });
    const ways = [{ column: columnFrom(one, up), side: up, off: -by }, { column: columnFrom(node, down), side: down, off: by }].filter(({ column, off }) => hasRoom(column, off));
    // Rather those that lead nowhere else, for others stand in the middle of what they lead to
    const { column = [], off = 0 } = ways.find(({ column, side }) => side[column.at(-1)!]!.length < 2) ?? ways[0] ?? {};
    for (const each of column) xs[each] = xs[each]! + off;
  }

  // What only just misses to stand under the one that it is joined to is put there, if it has room
  function straighten(layer: readonly number[], first: readonly (readonly number[])[], second: readonly (readonly number[])[]): void {
    for (const [i, node] of layer.entries()) {
      const [one, ...more] = first[node]!, [two, ...others] = second[node]!;
      if (one === undefined || more.length || (first === down && two !== undefined && !others.length)) continue;
      const wanted = xs[one]! + aside(node, one), off = Math.abs(wanted - xs[node]!), before = layer[i - 1], after = layer[i + 1];
      if (off < 0.01 || off > between || (first === up && two !== undefined && !others.length && Math.abs(xs[two]! + aside(node, two) - xs[node]!) < 0.01)) continue;
      if ((before === undefined || xs[before]! + apart(before, node) <= wanted) && (after === undefined || wanted + apart(node, after) <= xs[after]!)) xs[node] = wanted;
    }
  }
}

// Where things in a row stand that each want to be somewhere, and have to be so far apart: those that would get in each other's
// way stand together as a block, where all of them are as near to where they want to be as can be (least squares).
export function spread(row: readonly number[], wants: readonly { readonly at: number; readonly weight: number }[], apart: (a: number, b: number) => number): readonly number[] {
  const offsets: number[] = [];
  for (const [i, node] of row.entries()) offsets.push(i ? offsets[i - 1]! + apart(row[i - 1]!, node) : 0);
  const blocks: { sum: number; weight: number; size: number }[] = [];
  for (const [i, { at, weight }] of wants.entries()) {
    let block = { sum: (at - offsets[i]!) * weight, weight, size: 1 };
    for (let last = blocks.at(-1); last && last.sum / last.weight >= block.sum / block.weight; last = blocks.at(-1)) { block = { sum: last.sum + block.sum, weight: last.weight + block.weight, size: last.size + block.size }; blocks.pop(); }
    blocks.push(block);
  }
  return blocks.flatMap(({ sum: all, weight, size }) => new Array<number>(size).fill(all / weight)).map((at, i) => at + offsets[i]!);
}
