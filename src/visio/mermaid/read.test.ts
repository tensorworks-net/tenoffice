import { expect, test } from 'vitest';
import { isMermaid, readMermaid } from './read.ts';

test('nodes have the shapes of their brackets, and are said once', () => {
  const { nodes, direction } = readMermaid('flowchart LR\n a[One] --> b{Two?}\n b --> c((Three))\n a --> c\n d([S]) & e[(DB)] & f{{H}} & g[[Sub]] & h[/In/] & i(Round)');
  expect(direction).toBe('right');
  expect(nodes.map(({ id, label, shape }) => `${id} ${label} ${shape}`)).toEqual(['a One rectangle', 'b Two? diamond', 'c Three circle', 'd S stadium', 'e DB cylinder', 'f H hexagon', 'g Sub subroutine', 'h In leaning', 'i Round rounded']);
});

test('links are plain, dotted or thick, with words in them or behind them', () => {
  const { links } = readMermaid('graph TD\nA -->|yes| B; A -- no --> C\nA -.-> D\nA ==> E\nA --- F\nB <--> C\nA ~~~ B\nA -. maybe .-> G');
  expect(links.map(({ from, to, label, dashed, thick, hidden, startArrow, endArrow }) => [from, to, label, [dashed && 'dashed', thick && 'thick', hidden && 'hidden', startArrow && 'start', endArrow && 'end'].filter(Boolean).join(' ')])).toEqual([
    ['A', 'B', 'yes', 'end'], ['A', 'C', 'no', 'end'], ['A', 'D', '', 'dashed end'], ['A', 'E', '', 'thick end'], ['A', 'F', '', ''], ['B', 'C', '', 'start end'], ['A', 'B', '', 'hidden'], ['A', 'G', 'maybe', 'dashed end'],
  ]);
});

test('chains and several at once', () => {
  expect(readMermaid('graph LR\na & b --> c --> d').links.map(({ from, to }) => from + to)).toEqual(['ac', 'bc', 'cd']);
});

test('subgraphs hold what is said in them, and one another', () => {
  const { groups } = readMermaid('flowchart TB\nsubgraph one [First "part"]\n a --> b\n subgraph two\n  c\n end\nend\nb --> d');
  expect(groups).toEqual([{ id: 'one', title: 'First "part"', members: ['a', 'b', 'two'] }, { id: 'two', title: 'two', members: ['c'], parent: 'one' }]);
});

test('what was said before a subgraph is in it if it is said there again, but in no second one', () => {
  const { groups } = readMermaid('flowchart TB\na --> b\nsubgraph one\n direction LR\n b --> c\nend\nsubgraph two\n b --> d\nend');
  expect(groups).toEqual([{ id: 'one', title: 'one', members: ['b', 'c'], direction: 'right' }, { id: 'two', title: 'two', members: ['d'] }]);
});

test('labels lose their quotation marks, tags and escapes', () => {
  const { nodes } = readMermaid('graph TD\na["A (b) &amp; #35;1<br/>two"]\nb@{ shape: cyl, label: "Store" }\nc[x]:::big --> a\nstyle a fill:#fc3,stroke:#112233');
  expect(nodes).toEqual([{ id: 'a', label: 'A (b) & #1\ntwo', shape: 'rectangle', fill: 'FFCC33', stroke: '112233' }, { id: 'b', label: 'Store', shape: 'cylinder' }, { id: 'c', label: 'x', shape: 'rectangle' }]);
});

test('it is found in Markdown, and other diagrams are refused', () => {
  expect(readMermaid('Look:\n```mermaid\ngraph TD\na-->b\n```\nthere').links).toHaveLength(1);
  expect(isMermaid('graph TD\na-->b')).toBe(true);
  expect(isMermaid('graphs are nice')).toBe(false);
  expect(() => readMermaid('sequenceDiagram\nA->>B: hi')).toThrow('sequenceDiagram');
  expect(() => readMermaid('')).toThrow('no diagram');
});
