// The colors and styles there are to choose from for a diagram, as the parts of a file that hold them. Each box has a label
// that says what it is ('node1', 'sibTrans2D1'); the colors have a list for each label, and the style says how much of the
// theme's lines, fills and effects it gets. They go by the names that Office has for its own of the same look.
import { entryOf, setEntry } from '../../../entries.ts';
import { xml, writeXml, type XmlElement } from '../../../package/xml.ts';

// Labels that nearly always look alike.
const GROUPS: Readonly<Record<string, string>> = {
  boxes: 'node0 node1 lnNode1 node2 node3 node4 asst0 asst1 asst2 asst3 asst4',
  first: 'node1 lnNode1',
  edged: 'alignNode1',
  glass: 'vennNode1',
  pictures: 'fgImgPlace1 alignImgPlace1 bgImgPlace1',
  arrows: 'sibTrans2D1 fgSibTrans2D1 bgSibTrans2D1',
  branches: 'parChTrans2D1 parChTrans2D2 parChTrans2D3 parChTrans2D4',
  line: 'sibTrans1D1',
  tree: 'parChTrans1D1 parChTrans1D2 parChTrans1D3 parChTrans1D4',
  cards: 'fgAcc1 conFgAcc1 alignAcc1 bgAcc1',
  levels: 'fgAcc0 fgAcc2 fgAcc3 fgAcc4',
  clear: 'trAlignAcc1',
  solid: 'solidFgAcc1 solidAlignAcc1 solidBgAcc1',
  pale: 'fgAccFollowNode1 alignAccFollowNode1 bgAccFollowNode1',
  ground: 'bgShp',
  dark: 'dkBgShp',
  veil: 'trBgShp',
  front: 'fgShp',
  words: 'revTx',
};
const labelsOf = (name: string): readonly string[] => (entryOf(GROUPS, name) ?? name).split(' ');

type Look = Readonly<Record<string, string>>; // by group or label; what comes later counts more
const byLabel = (...looks: readonly Look[]): ReadonlyMap<string, string> => new Map(looks.flatMap((look) => Object.entries(look).flatMap(([name, value]) => labelsOf(name).map((label) => [label, value] as const))));

// ---- colors ----

// 'fill / line / letters'. A is the main color, B the one it goes to, P the paper, I the ink, and T the letters of the page, for
// what stands on it rather than in a box; At60 is 60% of it with
// white, As80 80% with black, Aa50 half transparent. 'A > B' goes from one to the other over all boxes, 'A ~ B' there
// and back, and 'A , B' takes turns. Without letters they are as the style has them.
const FILLED: Look = {
  boxes: 'A / P', edged: 'A / A', glass: 'Aa50 / P', pictures: 'At50 / P / P', arrows: 'At60 / At60', line: 'A / A / T', callout: 'A / At50 / T',
  branches: 'A / A / P', parChTrans2D1: 'At60 / At60 / P', tree: 'A / As80 / T', parChTrans1D1: 'A / As60 / T', parChTrans1D2: 'A / As60 / T',
  cards: 'Pa90 / A / I', levels: 'Pa90 / A / I', clear: 'Pa40 / A / I', solid: 'P / A / I', pale: 'At40a90 / At40a90 / I',
  ground: 'At40 / A / I', dark: 'As80 / A / P', veil: 'At50a40 / A / P', front: 'At60 / P / I', words: 'Pa0 / Ia0 / T',
};
const OUTLINED: Look = {
  boxes: 'P / As80 / I', edged: 'P / As80 / I', glass: 'Pa50 / As80', pictures: 'At40 / As80 / P', arrows: 'At60 / At60 / I', callout: 'A / A / T',
  cards: 'At40a90 / A / I', levels: 'At40a90 / A / I', clear: 'At40a40 / A / I', pale: 'Pt40a90 / Aa90 / I',
  parChTrans2D1: 'At60 / At60', parChTrans2D2: 'A / A', parChTrans2D3: 'A / A',
};
// What the shades have in common that go over the levels.
const SHADED: Look = {
  line: 'As90 > At50 / As90 > At50 / T', callout: 'A / A / T', arrows: 'As90 > At50 / As90 > At50',
  parChTrans2D1: 'As80 / As80', parChTrans2D2: 'At90 / At90', parChTrans2D3: 'At70 / At70', parChTrans2D4: 'At50 / At50 / I',
  parChTrans1D1: 'As80 / As80 / T', parChTrans1D2: 'At90 / At90 / T', parChTrans1D3: 'At70 / At70 / T', parChTrans1D4: 'At50 / At50 / T',
  fgAcc0: 'Pa90 / As80 / I', fgAcc2: 'Pa90 / At90 / I', fgAcc3: 'Pa90 / At70 / I', fgAcc4: 'Pa90 / At50 / I',
  ground: 'At40 / I / I', dark: 'As90 / I / P', front: 'At40 / P / I',
};
const RANGE: Look = {
  boxes: 'As80 / P', first: 'As80 > At70 / P', edged: 'As80 > At70 / As80 > At70', glass: 'As80a50 > At70a50 / P',
  node2: 'At99 / P', node3: 'At80 / P', node4: 'At70 / P', asst2: 'At99 / P', asst3: 'At80 / P', asst4: 'At70 / P', pictures: 'At50 > At20 / P / P',
  arrows: 'As90 > At70 / As90 > At70', line: 'As90 > At70 / As90 > At70 / T', parChTrans2D1: 'At60 / At60 / P', parChTrans2D4: 'At50 / At50 / P',
  parChTrans1D2: 'At99 / At99 / T', parChTrans1D3: 'At80 / At80 / T', parChTrans1D4: 'At70 / At70 / T',
  cards: 'Pa90 / As80 > At70 / I', solidFgAcc1: 'P / As80 > At70 / I', fgAcc2: 'Pa90 / At99 / I', fgAcc3: 'Pa90 / At80 / I', fgAcc4: 'Pa90 / At70 / I',
};
const LOOP: Look = {
  boxes: 'As80 / P', node0: 'As60 / P', node3: 'At99 / P', node4: 'At70 / P', asst2: 'At90 / P', asst3: 'At70 / P', asst4: 'At50 / P', pictures: 'At50 > At55 / P / P', first: 'As50 ~ At55 / P', edged: 'As50 ~ At55 / As50 ~ At55', glass: 'As80a50 ~ At50a50 / P', arrows: 'As90 ~ At50 / As90 ~ At50', line: 'As90 ~ At50 / As90 ~ At50 / T',
  cards: 'Pa90 / As50 ~ At55 / I', solidFgAcc1: 'P / As50 ~ At55 / I',
};
const CLEAR: Look = {
  boxes: 'Aa90 / P', node0: 'Aa80 / P', node1: 'Aa90 > Aa50 / P', lnNode1: 'As90 > At50a50 / P', edged: 'Aa90 > Aa50 / Aa90 > Aa50', glass: 'As80a50 > Aa80 / P',
  node2: 'Aa70 / P', node3: 'Aa50 / P', node4: 'Aa30 / P', asst3: 'Aa70 / P', asst4: 'Aa50 / P', pictures: 'At50 > At20 / P / P', fgImgPlace1: 'At50a90 > At20a50 / P / P',
  cards: 'Pa90 / Aa90 > Aa50 / I', clear: 'Pa40 / Aa90 > Aa50 / I', solidFgAcc1: 'P / Aa90 > Aa50 / I', fgAccFollowNode1: 'At40a90 > At40a50 / At40a90 / I',
};
// From one accent to the next, with the accent before and those after for the levels: Z, A, B, C, D.
const PAIR: Look = {
  boxes: 'Z / P', first: 'A > B / P', edged: 'A > B / A > B', glass: 'Aa50 > Ba50 / P', node2: 'B / P', node3: 'C / P', node4: 'D / P', asst0: 'A / Ps80', asst1: 'B / Ps80', asst2: 'C / P', asst3: 'D / P', asst4: 'E / P',
  pictures: 'At50 > Bt20 / P / P', fgImgPlace1: 'At50 > Bt50 / P / P', arrows: 'A > B / P', line: ' / A > B / T',
  parChTrans2D1: 'A / P / P', parChTrans2D2: 'B / P', parChTrans2D3: 'C / P', parChTrans2D4: 'D / P / P', parChTrans1D1: 'A / A / T', parChTrans1D2: 'B / B / T', parChTrans1D3: 'C / C / T', parChTrans1D4: 'D / D / T',
  cards: 'Pa90 / A > B / I', clear: 'Pa40 / A / I', solid: 'P / A > B / I', pale: 'At40a90 > Bt40a90 / At40a90 > Bt40a90 / I',
  fgAcc0: 'Pa90 / Z / I', fgAcc2: 'Pa90 / B / I', fgAcc3: 'Pa90 / C / I', fgAcc4: 'Pa90 / D / I', ground: 'At40 / I / I', dark: 'As90 / I / P', veil: 'At50a40 / A / P', front: 'At40 / P / I',
};
const inTurn = (change = ''): string => ['A', 'B', 'C', 'D', 'E'].map((color) => color + change).join(' , ');
const ALL: Look = {
  ...PAIR, first: `${inTurn()} / P`, edged: `${inTurn()} / ${inTurn()}`, glass: `${inTurn('a50')} / P`, node2: 'A / P', node3: 'B / P', node4: 'C / P', asst1: 'A / P', asst2: 'B / P', asst3: 'C / P', asst4: 'D / P', asst0: 'Z / P',
  pictures: 'Zt50 > At20 / P / P', fgImgPlace1: `${inTurn('t50')} / P / P`, arrows: `${inTurn()} / P`, line: `${inTurn()} / ${inTurn()} / T`, clear: 'Pa40 / Z / I', veil: 'Zt50a40 / A / P',
  parChTrans1D1: 'Z / Z / T', parChTrans1D2: 'A / A / T', parChTrans1D3: 'B / B / T', parChTrans1D4: 'C / C / T',
  cards: `Pa90 / ${inTurn()} / I`, solid: `P / ${inTurn()} / I`, pale: `${inTurn('t40a90')} / ${inTurn('t40a90')} / I`, fgAcc2: 'Pa90 / A / I', fgAcc3: 'Pa90 / B / I', fgAcc4: 'Pa90 / C / I',
};

const CHANGES = { t: 'a:tint', s: 'a:shade', a: 'a:alpha' } as const;
const METHODS: Readonly<Record<string, string>> = { '>': 'span', '~': 'cycle', ',': 'repeat' };

function colorList(name: string, said: string, named: Readonly<Record<string, string>>): XmlElement {
  const [first = '', sign = ',', ...rest] = said.split(' '), all = [first, ...rest.filter((word) => !(Object.hasOwn(METHODS, word)))].filter(Boolean);
  return xml(`dgm:${name}`, { meth: entryOf(METHODS, sign) }, all.map((word) => xml('a:schemeClr', { val: entryOf(named, word[0]!) },
    [...word.slice(1).matchAll(/([tsa])(\d+)/g)].map(([, change, percent]) => xml(CHANGES[change as keyof typeof CHANGES], { val: Number(percent) * 1000 })))));
}

export interface LookChoice {
  readonly id: string;                     // of the end of Office's own name for it: 'accent1_2', 'simple1'
  readonly title: string;
  readonly category: string;
}

interface Colors extends LookChoice {
  readonly looks: readonly Look[];
  readonly named: Readonly<Record<string, string>>;
}

const PLAIN = { P: 'lt1', I: 'dk1', T: 'tx1' }, accents = (from: number): Readonly<Record<string, string>> => Object.fromEntries(['Z', 'A', 'B', 'C', 'D', 'E'].map((letter, i) => [letter, `accent${((from + i + 4) % 6) + 1}`]));

export const COLORS: readonly Colors[] = [
  { id: 'accent0_1', title: 'Dark 1 Outline', category: 'mainScheme', looks: [FILLED, OUTLINED], named: { ...PLAIN, A: 'dk1' } },
  { id: 'accent0_2', title: 'Dark 2 Outline', category: 'mainScheme', looks: [FILLED, OUTLINED], named: { ...PLAIN, I: 'dk2', A: 'dk2' } },
  { id: 'accent0_3', title: 'Dark 2 Fill', category: 'mainScheme', looks: [FILLED], named: { ...PLAIN, P: 'lt2', A: 'dk2' } },
  { id: 'colorful1', title: 'Accent Colors', category: 'colorful', looks: [FILLED, ALL], named: { ...PLAIN, ...accents(2) } },
  ...[2, 3, 4, 5].map((from): Colors => ({ id: `colorful${from}`, title: `Accent Colors ${from} to ${from + 1}`, category: 'colorful', looks: [FILLED, PAIR], named: { ...PLAIN, ...accents(from) } })),
  ...[1, 2, 3, 4, 5, 6].flatMap((accent) => ([['Outline', [FILLED, OUTLINED]], ['Fill', [FILLED]], ['Gradient Range', [FILLED, SHADED, RANGE]], ['Gradient Loop', [FILLED, SHADED, LOOP]], ['Transparent Gradient Range', [FILLED, SHADED, CLEAR]]] as const)
    .map(([title, looks], i): Colors => ({ id: `accent${accent}_${i + 1}`, title: `${title}, Accent ${accent}`, category: `accent${accent}`, looks, named: { ...PLAIN, A: `accent${accent}` } }))),
];

const URN = 'urn:microsoft.com/office/officeart/2005/8/';
const written = (root: XmlElement): Uint8Array => new TextEncoder().encode(writeXml(root));
const heading = ({ id, title, category }: LookChoice, kind: string): readonly XmlElement[] => [xml('dgm:title', { val: title }), xml('dgm:desc', { val: '' }), xml('dgm:catLst', null, xml('dgm:cat', { type: category, pri: 10000 + (Number(/(?<!\d)\d+$/.exec(id)![0]) + (kind === '3D' ? 10 : 0)) * 100 }))];

export function writeColors(colors: Colors): Uint8Array {
  return written(xml('dgm:colorsDef', { uniqueId: `${URN}colors/${colors.id}` }, heading(colors, 'colors'), [...byLabel(...colors.looks)].map(([label, said]) => {
    const [fill = '', line = '', letters = ''] = said.split(' / ');
    return xml('dgm:styleLbl', { name: label }, colorList('fillClrLst', fill, colors.named), colorList('linClrLst', line, colors.named), xml('dgm:effectClrLst'), xml('dgm:txLinClrLst'),
      colorList('txFillClrLst', letters, colors.named), xml('dgm:txEffectClrLst'));
  })));
}

// ---- styles ----

// Which of the theme's lines, fills and effects a box gets, and what color its letters have if the colors do not say: P the
// paper, I and D the ink, - whatever is around. By the groups in this order, then those that differ from their group.
const ORDER = ['boxes', 'edged', 'glass', 'pictures', 'arrows', 'branches', 'line', 'tree', 'callout', 'cards', 'levels', 'clear', 'solid', 'pale', 'ground', 'dark', 'veil', 'front', 'words'];
interface Style extends LookChoice {
  readonly says: string;
  readonly solid?: Solid;
  readonly scene?: string;                 // the camera and the light of the whole, where it is seen from aside
  readonly urn?: string;
}
// How a box stands out: its camera and light, and the edges, thickness and matter of thick boxes and of thin ones. Those
// in front and behind are as far from the others.
interface Solid {
  readonly light: readonly [rig: string, direction: string, turn?: readonly [lat: number, lon: number, rev: number]];
  readonly thick: string;
  readonly thin: string;
  readonly apart: number;
}

export const STYLES: readonly Style[] = [
  { id: 'simple1', title: 'Simple Fill', category: 'simple', says: '210P 210P 210I 210- 010P 210P 100- 200- 210- 210- 210- 110- 210- 210- 010- 010- 010- 210- 000-' },
  { id: 'simple2', title: 'White Outline', category: 'simple', says: '311P 211P 310I 311- 011P 311P 100- 200- 211- 210- 210- 110- 210- 210- 010- 010- 010- 311- 000-' },
  { id: 'simple3', title: 'Subtle Effect', category: 'simple', says: '021D 121D 020I 111- 021D 121D 100- 200- 121- 110- 110- 110- 110- 110- 011- 011- 010- 121- 000- lnNode1=120D' },
  { id: 'simple4', title: 'Moderate Effect', category: 'simple', says: '032P 132P 030I 012- 032P 032P 100- 100- 211- 110- 110- 110- 110- 110- 012- 012- 010- 032- 000- lnNode1=132P' },
  { id: 'simple5', title: 'Intense Effect', category: 'simple', says: '033P 133P 033I 013- 033P 033P 100- 200- 101- 112- 112- 110- 112- 112- 012- 013- 010- 033- 000-' },
  {
    id: '3d1', title: 'Polished', category: '3D', says: '032P 132P 011I 032- 032P 031P 100- 200- 210- 112- 112- 112- 112- 112- 030- 020- 010- 013P 000- lnNode1=031P node2=031P node3=031P node4=031P',
    solid: { light: ['flat', 't'], thick: 'bevelT 120900 88900, bevelB 88900 31750 angle, plastic', thin: 'bevelT 50800 50800, extrusionH 12700, plastic', apart: 190500 },
  },
  {
    id: '3d2', title: 'Inset', category: '3D', says: '032P 032P 032I 010- 012P 010P 100- 200- 210- 112- 112- 112P 112- 112- 030- 012P 010- 012P 000- lnNode1=132P',
    solid: { light: ['threePt', 't', [0, 0, 7500000]], thick: 'bevelT 127000 25400 relaxedInset, plastic', thin: 'bevelT 120650 38100 relaxedInset, extrusionH 63500, dkEdge', apart: 152400 },
  },
  {
    id: '3d3', title: 'Cartoon', category: '3D', says: '011P 012P 010I 011- 010P 010- 100- 200- 210- 010- 010- 011- 010- 010- 110- 010- 110- 010- 100- node1=012P',
    solid: { light: ['balanced', 't'], thick: 'bevelT 88900 203200, bevelB 165100 254000, contourW 19050, metal', thin: 'bevelT 88900 203200, bevelB 165100 254000, contourW 19050, metal', apart: 300000 },
  },
  {
    id: '3d4', title: 'Powder', category: '3D', says: '010P 110P 010I 010- 010P 010- 100- 200- 210- 110- 110- 110P 110- 110- 010- 010- 010- 010- 000-',
    solid: { light: ['flat', 't'], thick: 'bevelT 127000 25400 softRound, translucentPowder', thin: 'bevelT 25400 6350 softRound, extrusionH 1700, dkEdge', apart: 12700 },
  },
  {
    id: '3d6', title: 'Flat Scene', category: '3D', says: '012P 112P 012I 012- 112P 012P 100- 200I 210- 112- 110- 112- 112- 012- 010- 012- 010- 012- 000-',
    solid: { light: ['threePt', 't'], thick: 'bevelT 50800 50800, bevelB 50800 50800, plastic', thin: 'bevelT 25400 25400, bevelB 25400 25400, plastic', apart: 50080 },
    scene: '<a:camera prst="perspectiveRelaxedModerately" zoom="92000"/><a:lightRig rig="balanced" dir="t"><a:rot lat="0" lon="0" rev="12700000"/></a:lightRig>',
  },
  {
    id: '3d8', title: 'Sunset Scene', category: '3D', urn: 'urn:microsoft.com/office/officeart/2009/2/', says: '012P 012P 012I 010- 012P 010P 100- 200- 210- 012- 010- 012- 012- 010- 010- 010- 010- 012P 000-',
    solid: { light: ['threePt', 't'], thick: 'bevelT 120650 38100 relaxedInset, bevelB 120650 57150 relaxedInset, extrusionH 190500, matte', thin: 'bevelT 50800 19050 relaxedInset, extrusionH 63500, matte', apart: 152400 },
    scene: '<a:camera prst="perspectiveHeroicExtremeRightFacing" zoom="82000"><a:rot lat="21300000" lon="20400000" rev="180000"/></a:camera><a:lightRig rig="morning" dir="t"><a:rot lat="0" lon="0" rev="20400000"/></a:lightRig>',
  },
  {
    id: '3d9', title: 'Bird\'s Eye Scene', category: '3D', says: '012P 112P 012I 010- 010P 010P 100- 200- 210- 110- 010- 012- 110- 110- 010- 010P 010- 010P 000-',
    solid: { light: ['threePt', 't'], thick: 'bevelT 165100 coolSlant, extrusionH 152250, matte', thin: 'matte', apart: 227350 },
    scene: '<a:camera prst="perspectiveRelaxed"><a:rot lat="19149996" lon="20104178" rev="1577324"/></a:camera><a:lightRig rig="soft" dir="t"/>',
  },
];

const REFERENCES = ['a:lnRef', 'a:fillRef', 'a:effectRef'], NO_COLOR = xml('a:scrgbClr', { r: 0, g: 0, b: 0 }), LETTERS: Readonly<Record<string, string>> = { P: 'lt1', I: 'tx1', D: 'dk1' };
const THICK = new Set(['boxes', 'edged', 'glass', 'pictures', 'branches'].flatMap(labelsOf));

const sceneOf = (light: Solid['light'], isFlat: boolean): XmlElement => {
  const [rig, dir, turn] = isFlat ? ['threePt', 't'] as const : light;
  return xml('dgm:scene3d', null, xml('a:camera', { prst: 'orthographicFront' }), xml('a:lightRig', { rig, dir }, turn && xml('a:rot', { lat: turn[0], lon: turn[1], rev: turn[2] })));
};

function depthOf(said: string, z: number): XmlElement {
  const attributes: Record<string, string | number> = z ? { z } : {}, edges: XmlElement[] = [];
  for (const word of said.split(', ')) {
    const [name = '', ...values] = word.split(' '), form = values.find((value) => /^\D/.test(value)), [w, h] = values.filter((value) => value !== form);
    if (name.startsWith('bevel')) edges.push(xml(`a:${name}`, { w, h, prst: form }));
    else if (values[0]) setEntry(attributes, name, values[0]);
    else attributes['prstMaterial'] = name;
  }
  return xml('dgm:sp3d', attributes, edges);
}

export function writeStyle(style: Style): Uint8Array {
  const { id, solid, scene, urn = URN } = style;
  const says = byLabel(Object.fromEntries(style.says.split(' ').map((word, i) => (i < ORDER.length ? [ORDER[i]!, word] : word.split('=') as [string, string]))));
  return written(xml('dgm:styleDef', { uniqueId: `${urn}quickstyle/${id}` }, heading(style, style.category), scene ? xml('dgm:scene3d', null, { raw: scene }) : sceneOf(['threePt', 't'], true), [...says].map(([label, word]) => {
    const isLine = /1D\d|callout|revTx/.test(label), z = !solid ? 0 : /^(fg|conFg|solidFg)/.test(label) ? solid.apart : /^(bg|dkBg|trBg|solidBg)/.test(label) ? -solid.apart : 0;
    return xml('dgm:styleLbl', { name: label }, sceneOf(solid?.light ?? ['threePt', 't'], !solid || isLine), solid && !isLine ? depthOf(THICK.has(label) ? solid.thick : solid.thin, z) : xml('dgm:sp3d'), xml('dgm:txPr'),
      xml('dgm:style', null, REFERENCES.map((name, i) => xml(name, { idx: word[i] }, NO_COLOR)), xml('a:fontRef', { idx: 'minor' }, entryOf(LETTERS, word[3]!) && xml('a:schemeClr', { val: entryOf(LETTERS, word[3]!) }))));
  })));
}
