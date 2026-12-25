// Presentations with every transition and every preset of an animation, for LibreOffice to say what it calls them.
import { writeFileSync } from 'node:fs';
import { createPresentation, write, type Presentation, type Slide, type TimeNode, type Transition } from '../src/slides/index.ts';
import { richText } from '../src/core/text/text.ts';

const [out = '.'] = process.argv.slice(2), base = createPresentation(), blank = Object.keys(base.layouts).find((id) => base.layouts[id]!.name === 'Blank')!;
const sides = ['l', 'r', 'u', 'd'], corners = ['lu', 'ru', 'ld', 'rd'], eight = [...sides, ...corners], inOut = ['in', 'out'], two = ['horz', 'vert'];
const all: [string, Record<string, string>][] = [
  ...['circle', 'diamond', 'dissolve', 'newsflash', 'plus', 'random', 'wedge', 'cut', 'fade', 'flash', 'honeycomb'].map((type) => [type, {}] as [string, Record<string, string>]),
  ['cut', { thruBlk: '1' }], ['fade', { thruBlk: '1' }],
  ...two.flatMap((dir) => ['blinds', 'checker', 'comb', 'randomBar'].map((type) => [type, { dir }] as [string, Record<string, string>])),
  ...eight.flatMap((dir) => ['cover', 'pull'].map((type) => [type, { dir }] as [string, Record<string, string>])), ...sides.flatMap((dir) => ['push', 'wipe'].map((type) => [type, { dir }] as [string, Record<string, string>])),
  ...corners.map((dir) => ['strips', { dir }] as [string, Record<string, string>]), ...two.flatMap((orient) => inOut.map((dir) => ['split', { orient, dir }] as [string, Record<string, string>])),
  ...['1', '2', '3', '4', '8'].map((spokes) => ['wheel', { spokes }] as [string, Record<string, string>]), ...inOut.map((dir) => ['zoom', { dir }] as [string, Record<string, string>]),
  ...['conveyor', 'ferris', 'flip', 'gallery', 'prism', 'reveal', 'shred', 'switch', 'vortex', 'warp', 'window', 'doors', 'glitter', 'ripple', 'flythrough', 'pan'].map((type) => [type, {}] as [string, Record<string, string>]),
  ['prism', { isInverted: '1' }], ['prism', { isContent: '1' }], ['wheelReverse', { spokes: '1' }], ['doors', { dir: 'vert' }], ['doors', { dir: 'horz' }],
  ...['airplane', 'crush', 'curtains', 'drape', 'fallOver', 'fracture', 'origami', 'pageCurlDouble', 'pageCurlSingle', 'peelOff', 'prestige', 'wind'].map((type) => [type, {}] as [string, Record<string, string>]), ['morph', { option: 'byObject' }],
];
const slide = (id: number, rest: Partial<Slide>): Slide => ({ id: String(id), layout: blank, shapes: [{ type: 'shape', id: '2', name: 'Box', frame: { x: 100, y: 100, width: 200, height: 100 }, geometry: { preset: 'rect' }, text: richText('text') }], ...rest });
const save = async (name: string, slides: readonly Slide[]): Promise<void> => writeFileSync(`${out}/${name}.pptx`, await write({ ...base, slides } as Presentation, 'pptx'));
await save('transitions', all.map(([type, options], i) => slide(256 + i, { name: JSON.stringify([type, options]), transition: { type, options, speed: 'fast' } as Transition })));

const effect = (cls: string, id: number, subtype: number): Slide['timing'] => {
  const node: TimeNode = { type: 'parallel', id: '5', fill: 'hold', nodeType: 'clickEffect', preset: { class: cls, id, subtype }, group: 0, start: [{ delay: 0 }], children: [
    { type: 'set', id: '6', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], target: { shape: '2' }, attribute: ['style.visibility'], to: 'visible' }] };
  return { root: { type: 'parallel', id: '1', duration: 'indefinite', restart: 'never', nodeType: 'tmRoot', children: [{ type: 'sequence', id: '2', duration: 'indefinite', nodeType: 'mainSeq', concurrent: true, next: [{ event: 'onNext', delay: 0, target: { slide: true } }], previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }], children: [
    { type: 'parallel', id: '3', fill: 'hold', start: [{ delay: 'indefinite' }], children: [{ type: 'parallel', id: '4', fill: 'hold', start: [{ delay: 0 }], children: [node] }] }] }] } };
};
for (const [cls, most] of [['entr', 60], ['exit', 60], ['emph', 40], ['path', 70]] as const) {
  await save(`presets-${cls}`, Array.from({ length: most }, (_, i) => slide(256 + i, { name: `${cls} ${i + 1}`, timing: effect(cls, i + 1, 0)! })));
}
await save('subtypes', [2, 3, 5, 12, 16, 17, 18, 22, 21].flatMap((id) => Array.from({ length: 65 }, (_, sub) => sub)
  .map((sub) => ({ name: `entr ${id} ${sub}`, timing: effect('entr', id, sub)! }))).map((rest, i) => slide(256 + i, rest)));
