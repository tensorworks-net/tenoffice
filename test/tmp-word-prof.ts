// Temporary: what a processor profile says, by function: own time, and with what it calls.
import { readFileSync } from 'node:fs';
interface Node { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[]; hitCount: number }
const { nodes, samples, timeDeltas } = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { nodes: Node[]; samples: number[]; timeDeltas: number[] };
const byId = new Map(nodes.map((node) => [node.id, node])), parent = new Map<number, number>();
for (const node of nodes) for (const child of node.children ?? []) parent.set(child, node.id);
const nameOf = ({ callFrame: { functionName, url, lineNumber } }: Node) => `${functionName || '(anonymous)'} ${url.split('/repo/').at(-1)!.split('/').slice(-3).join('/')}:${lineNumber + 1}`;
const own = new Map<string, number>(), all = new Map<string, number>(); let total = 0;
for (const [i, id] of samples.entries()) {
  const time = timeDeltas[i]! / 1000; total += time;
  own.set(nameOf(byId.get(id)!), (own.get(nameOf(byId.get(id)!)) ?? 0) + time);
  const seen = new Set<string>();
  for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) seen.add(nameOf(byId.get(at)!));
  for (const name of seen) all.set(name, (all.get(name) ?? 0) + time);
}
const show = (title: string, map: Map<string, number>, count: number) => { console.log(title); for (const [name, ms] of [...map].sort((a, b) => b[1] - a[1]).slice(0, count)) console.log(ms.toFixed(0).padStart(7), name); };
console.log('total', total.toFixed(0)); show('own', own, 28); show('with what they call', all, 60);
