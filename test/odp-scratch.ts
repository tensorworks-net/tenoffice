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

const tree = (children: readonly TimeNode[], own: Partial<TimeNode> = {}): NonNullable<Slide['timing']> => ({ root: { type: 'parallel', id: '1', duration: 'indefinite', restart: 'never', nodeType: 'tmRoot', children: [{ type: 'sequence', id: '2', duration: 'indefinite', nodeType: 'mainSeq', concurrent: true, next: [{ event: 'onNext', delay: 0, target: { slide: true } }], previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }], children: [
  { type: 'parallel', id: '3', fill: 'hold', start: [{ delay: 'indefinite' }], children: [{ type: 'parallel', id: '4', fill: 'hold', start: [{ delay: 0 }], children: [{ type: 'parallel', id: '5', fill: 'hold', nodeType: 'clickEffect', preset: { class: 'entr', id: 10, subtype: 0 }, group: 0, start: [{ delay: 0 }], ...own, children }] }] }] }] } });
const filters = ['blinds(horizontal)', 'blinds(vertical)', 'box(in)', 'box(out)', 'checkerboard(across)', 'checkerboard(down)', 'circle(in)', 'circle(out)', 'diamond(in)', 'diamond(out)', 'plus(in)', 'plus(out)', 'barn(inVertical)', 'barn(inHorizontal)', 'barn(outVertical)', 'barn(outHorizontal)',
  'randombar(horizontal)', 'randombar(vertical)', 'strips(downLeft)', 'strips(downRight)', 'strips(upLeft)', 'strips(upRight)', 'wedge', 'wheel(1)', 'wheel(2)', 'wheel(3)', 'wheel(4)', 'wheel(8)', 'wipe(left)', 'wipe(right)', 'wipe(up)', 'wipe(down)', 'slide(fromLeft)', 'slide(fromRight)', 'slide(fromTop)', 'slide(fromBottom)', 'fade', 'dissolve', 'image', 'pixelate'];
const at = { start: [{ delay: 0 }], duration: 0.5, target: { shape: '2' } } as const;
const nodes: [string, readonly TimeNode[], Partial<TimeNode>?][] = [
  ...filters.flatMap((effect) => (['in', 'out'] as const).map((transition) => [`${effect} ${transition}`, [{ type: 'effect', transition, effect, ...at }]] as [string, TimeNode[]])),
  ...['ppt_x', 'ppt_y', 'ppt_w', 'ppt_h', 'r', 'xshear', 'yshear', 'style.opacity', 'style.rotation', 'style.fontSize', 'style.visibility', 'ppt_r', 'style.fontWeight', 'style.fontFamily', 'style.fontStyle', 'style.textDecorationUnderline', 'fill.on', 'fill.type', 'stroke.on', 'stroke.color', 'fillcolor', 'style.color', 'ppt_c', 'imageData.gain', 'stroke.opacity', 'scale', 'shadow.on', 'fill.opacity']
    .map((name) => [`set ${name}`, [{ type: 'set', attribute: [name], to: 'x', ...at }]] as [string, TimeNode[]]),
  ['anim', [{ type: 'animate', attribute: ['ppt_x'], steps: 'linear', valueType: 'number', additive: 'base', ...at, keyframes: [{ at: 0, value: '0-#ppt_w/2' }, { at: 0.4, value: '#ppt_x+.1' }, { at: 1, value: '#ppt_x' }] }]],
  ['anim2', [{ type: 'animate', attribute: ['ppt_y'], steps: 'linear', valueType: 'number', additive: 'sum', ...at, keyframes: [{ at: 0, value: 0, formula: 'sin(2*pi*$)*#ppt_h+rand(1)' }, { at: 1, value: 1 }] }]],
  ['animfromto', [{ type: 'animate', attribute: ['ppt_y'], steps: 'linear', valueType: 'number', from: '#ppt_y', to: '#ppt_y+.31', by: '.1', ...at }]],
  ['fontsize', [{ type: 'animate', attribute: ['style.fontSize'], steps: 'linear', valueType: 'number', to: '1.5', ...at }]],
  ['color', [{ type: 'color', attribute: ['style.color'], colorSpace: 'rgb', direction: 'clockwise', to: { color: { theme: 'accent2' } }, ...at }]],
  ['colorhsl', [{ type: 'color', attribute: ['fillcolor'], colorSpace: 'hsl', direction: 'counterclockwise', by: { channels: [120, 0.1, -0.2] }, ...at }]],
  ['colorrgb', [{ type: 'color', attribute: ['stroke.color'], colorSpace: 'rgb', by: { channels: [0.1, 0.2, 0.3] }, ...at }]],
  ['motion', [{ type: 'motion', path: 'M 0 0 L 0.25 0 E', origin: 'layout', attribute: ['ppt_x', 'ppt_y'], ...at }]],
  ['rotate', [{ type: 'rotate', by: 360, attribute: ['r'], ...at }]],
  ['scale', [{ type: 'scale', by: { x: 1.5, y: 1.2 }, ...at }]], ['scaleft', [{ type: 'scale', from: { x: 0, y: 0 }, to: { x: 1.2, y: 1 }, ...at }]],
  ['times', [{ type: 'effect', transition: 'in', effect: 'fade', ...at, accelerate: 0.2, decelerate: 0.3, autoReverse: true, repeat: 3, speed: 0.5, fill: 'freeze', restart: 'whenNotActive' }]],
  ['repeat', [{ type: 'effect', transition: 'in', effect: 'fade', ...at, repeat: 'indefinite', repeatDuration: 4 }]],
  ['filter', [{ type: 'effect', transition: 'in', effect: 'fade', ...at, timeFilter: '0, 0; .2, .5; .8, .5; 1, 0' }]],
  ['paragraph', [{ type: 'effect', transition: 'in', effect: 'fade', ...at, target: { shape: '2', paragraphs: [0, 0] } }]],
  ['background', [{ type: 'effect', transition: 'in', effect: 'fade', ...at, target: { shape: '2', background: true } }]],
  ['letters', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { iterate: { by: 'letter', delay: { share: 0.1 } } }],
  ['words', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { iterate: { by: 'word', delay: 0.2, backwards: true } }],
  ['with', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { nodeType: 'withEffect', start: [{ delay: 0.7 }] }], ['after', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { nodeType: 'afterEffect' }],
  ['command', [{ type: 'command', command: { type: 'call', text: 'playFrom(0.0)' }, ...at }]], ['toggle', [{ type: 'command', command: { type: 'call', text: 'togglePause' }, ...at }]], ['verb', [{ type: 'command', command: { type: 'verb', text: '1' }, ...at }]], ['stop', [{ type: 'command', command: { type: 'call', text: 'stop' }, ...at }]],
  ['dim', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { followers: [{ type: 'set', follows: 'sameClick', afterEffect: true, duration: 0.001, fill: 'hold', attribute: ['style.visibility'], to: 'hidden', target: { shape: '2' }, start: [{ event: 'onEnd', delay: 0, node: '5' }] }] }],
  ['dimcolor', [{ type: 'effect', transition: 'in', effect: 'fade', ...at }], { followers: [{ type: 'color', follows: 'nextClick', afterEffect: true, duration: 0.001, fill: 'hold', attribute: ['ppt_c'], colorSpace: 'rgb', to: { color: { rgb: 'FF0000' } }, target: { shape: '2' } }] }],
];
await save('nodes', nodes.map(([name, children, own], i) => slide(256 + i, { name, timing: tree(children, own) })));
const trigger = tree([{ type: 'effect', transition: 'in', effect: 'fade', ...at }]), sequence = trigger.root!.children![0]!;
await save('trigger', [slide(256, { name: 'trigger', timing: { root: { ...trigger.root!, children: [{ ...sequence, nodeType: 'interactiveSeq', restart: 'whenNotActive', fill: 'hold', start: [{ event: 'onClick', delay: 0, target: { shape: '2' } }], endSync: { event: 'end', delay: 0, children: 'all' }, next: [{ event: 'onClick', delay: 0, target: { shape: '2' } }] }] } } })]);
