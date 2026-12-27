import { expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { Package } from '../../package/opc.ts';
import { parseXml } from '../../package/xml.ts';
import { isParagraph, richText } from '../../text/text.ts';
import { loadPresets } from '../geometry/presets.ts';
import type { Frame, Shape } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import { MediaReader } from '../ooxml/context.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { asListStyle, shapeParagraphs } from '../paint/paragraphs.ts';
import { layOutDiagram, type DiagramSource } from './layout.ts';
import { readLooks } from './looks.ts';
import { pointsShown } from './showing.ts';

const environment: DrawingEnvironment = {
  fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors }, presets: await loadPresets(),
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle(defaults)], box }, environment),
};

// ---- diagrams as text: 'A(B C*)' is a point A with a point B and an assistant C below it ----

interface Node { readonly name: string; readonly isAssistant: boolean; readonly children: readonly Node[] }

function outline(text: string): Node[] {
  let at = 0;
  const list = (): Node[] => {
    const nodes: Node[] = [];
    while (at < text.length && text[at] !== ')') {
      const [name] = /^[^\s()*]+/.exec(text.slice(at)) ?? [''];
      at += name.length;
      const isAssistant = text[at] === '*';
      if (isAssistant) at++;
      let children: Node[] = [];
      if (text[at] === '(') { at++; children = list(); at++; }
      if (name) nodes.push({ name, isAssistant, children }); else at++;
    }
    return nodes;
  };
  return list();
}

// `hand` is what somebody changed of boxes: the point, the box's name and the settings.
function data(text: string, runs: Readonly<Record<string, string>> = {}, looks: Readonly<Record<string, string>> = {}, hand: readonly string[] = []): string {
  const points = ['<dgm:pt modelId="doc" type="doc"/>'], connections: string[] = [];
  const add = (nodes: readonly Node[], parent: string): void => nodes.forEach(({ name, isAssistant, children }, i) => {
    points.push(`<dgm:pt modelId="${name}"${isAssistant ? ' type="asst"' : ''}><dgm:spPr>${looks[name] ?? ''}</dgm:spPr><dgm:t><a:bodyPr/><a:p><a:r><a:rPr${runs[name] ?? ''}/><a:t>${name}</a:t></a:r></a:p></dgm:t></dgm:pt>`);
    points.push(`<dgm:pt modelId="${name}-p" type="parTrans"/><dgm:pt modelId="${name}-s" type="sibTrans"/>`);
    connections.push(`<dgm:cxn modelId="${name}-c" srcId="${parent}" destId="${name}" srcOrd="${i}" destOrd="0" parTransId="${name}-p" sibTransId="${name}-s"/>`);
    add(children, name);
  });
  add(outline(text), 'doc');
  hand.forEach((settings, i) => points.push(`<dgm:pt modelId="hand${i}" type="pres"><dgm:prSet ${settings}/></dgm:pt>`));
  return `<dgm:dataModel><dgm:ptLst>${points.join('')}</dgm:ptLst><dgm:cxnLst>${connections.join('')}</dgm:cxnLst></dgm:dataModel>`;
}

const constraints = (...list: readonly string[]): string => `<dgm:constrLst>${list.map((one) => `<dgm:constr ${one}/>`).join('')}</dgm:constrLst>`;
const rules = (...list: readonly string[]): string => `<dgm:ruleLst>${list.map((one) => `<dgm:rule ${one}/>`).join('')}</dgm:ruleLst>`;
const algorithm = (type: string, parameters: Readonly<Record<string, string | number>> = {}): string =>
  `<dgm:alg type="${type}">${Object.entries(parameters).map(([name, value]) => `<dgm:param type="${name}" val="${value}"/>`).join('')}</dgm:alg>`;
const box = (name: string, ...content: readonly string[]): string => `<dgm:layoutNode name="${name}">${content.join('')}</dgm:layoutNode>`;
const each = (axis: string, points: string, ...content: readonly string[]): string => `<dgm:forEach axis="${axis}" ptType="${points}">${content.join('')}</dgm:forEach>`;
const next = (...content: readonly string[]): string => `<dgm:forEach axis="followSib" ptType="sibTrans" cnt="1" hideLastTrans="0">${content.join('')}</dgm:forEach>`;
const RECT = '<dgm:shape type="rect"/>', SELF = '<dgm:presOf axis="self" ptType="node"/>', SHRINKS = rules('type="primFontSz" val="5"');
const text = (name: string, ...more: readonly string[]): string => box(name, algorithm('tx'), RECT, SELF, ...more);

const parts = new Package();
function layOut(
  definition: string, points: string, width = 400, height = 200, runs: Readonly<Record<string, string>> = {}, looks: Readonly<Record<string, string>> = {}, hand?: readonly string[], { colors, style }: { readonly colors?: string; readonly style?: string } = {},
): readonly Shape[] {
  const source: DiagramSource = {
    data: parseXml(data(points, runs, looks, hand)), layout: parseXml(`<dgm:layoutDef>${definition}</dgm:layoutDef>`), context: { package: parts, source: 'data', media: new MediaReader(parts) },
    ...(colors && { colors: parseXml(colors) }), ...(style && { style: parseXml(style) }),
  };
  return layOutDiagram(source, width, height, environment);
}

const frames = (shapes: readonly Shape[]): number[][] => shapes.map(({ frame: { x, y, width, height } = { x: 0, y: 0, width: 0, height: 0 } }) => [x, y, width, height].map(Math.round));
const words = ({ text: said }: Shape): string => said?.blocks.filter(isParagraph).map(({ content }) => content.map((run) => run.text).join('')).join('|') ?? '';
const sizes = (shapes: readonly Shape[]): (number | undefined)[] => shapes.flatMap((shape) => shape.text?.blocks.filter(isParagraph).map(({ content }) => content[0]?.props?.size) ?? []);
const isNear = (value: number | undefined, wanted: number): void => expect(Math.abs((value ?? NaN) - wanted)).toBeLessThan(1);

// ---- rows ----

test('a row that is too long becomes smaller, and what goes by the size of its boxes with it', () => {
  const definition = box('row', algorithm('lin'), constraints(
    'type="w" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" refType="w" refFor="ch" refForName="one" fact="0.5"',
    'type="w" for="ch" forName="space" refType="w" refFor="ch" refForName="one" fact="0.25"'),
    each('ch', 'node', text('one'), next(box('space', algorithm('sp')))));
  const shapes = layOut(definition, 'A B');
  expect(shapes.map(words)).toEqual(['A', 'B']);
  expect(frames(shapes)).toEqual([[0, 60, 160, 80], [200, 60, 160, 80]]);
});

test('where rules name the boxes that may become smaller, only they do', () => {
  const definition = box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="w" for="ch" forName="fixed" refType="w" fact="0.25"'), rules('type="w" for="ch" forName="one" val="0"'),
    each('ch', 'node', text('one')), box('fixed', algorithm('sp'), RECT));
  expect(frames(layOut(definition, 'A B')).map(([, , width]) => width)).toEqual([150, 150, 100]);
});

test('a box that grows with its text has room for that inside its outline, so that its letters stay as they are', () => {
  const grows = rules('type="h" val="INF"'), size = 'type="primFontSz" for="ch" forName="one" op="equ" val="40"', round = '<dgm:shape type="roundRect"/>';
  const definition = box('column', algorithm('lin', { linDir: 'fromT' }), constraints('type="w" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" val="5"', size), rules('type="primFontSz" for="ch" forName="one" val="5"'),
    each('ch', 'node', box('one', algorithm('tx'), round, SELF, grows)));
  const shapes = layOut(definition, 'A B', 400, 300);
  expect(sizes(shapes)).toEqual([40, 40]);
  expect(shapes[0]!.frame!.height).toBeGreaterThan(40);
});

test('a layout that says of itself that it may be of any size gets that of its frame', () => {
  const row = (...own: string[]): string => box('row', algorithm('lin'), constraints(...own, 'type="w" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" refType="h"'), each('ch', 'node', text('one')));
  expect(frames(layOut(row('type="w" val="INF"', 'type="h" val="INF"'), 'A B'))).toEqual(frames(layOut(row(), 'A B')));
});

test('boxes of a fixed proportion take no more of a row than that', () => {
  const definition = box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w" fact="0.5"', 'type="h" for="ch" forName="one" refType="h"'), each('ch', 'node', box('one', algorithm('composite', { ar: 1 }), text('inner'))));
  expect(frames(layOut(definition, 'A', 400, 100))).toEqual([[150, 0, 100, 100]]);
});

test('what a box further out says of those in a row becomes smaller with them', () => {
  const row = box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"'), each('ch', 'node', text('one'), next(box('space', algorithm('sp')))));
  const definition = box('all', algorithm('composite'), constraints('type="w" for="ch" forName="row" refType="w"', 'type="w" for="des" forName="space" refType="w" fact="0.5"'), row);
  expect(frames(layOut(definition, 'A B')).map(([x, , width]) => [x, width])).toEqual([[0, 133], [200, 133]]); // and a space after the last
});

test('boxes of a row are as wide as what is in them, and rows may go by the size of boxes in others', () => {
  const upper = box('upper', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"'), each('ch', 'node', text('one')));
  const lower = box('lower', algorithm('lin'), constraints('type="w" for="ch" forName="group" refType="w"'), each('ch', 'node', box('group', algorithm('composite'), constraints('type="userA"', 'type="w" for="ch" forName="two" refType="userA" fact="0.5"'), text('two'))));
  const definition = box('all', algorithm('composite'), constraints(
    'type="h" for="ch" forName="upper" refType="h" fact="0.5"', 'type="t" for="ch" forName="lower" refType="h" fact="0.5"', 'type="h" for="ch" forName="lower" refType="h" fact="0.5"',
    'type="userA" for="des" refType="w" refFor="des" refForName="one"'), upper, lower);
  expect(frames(layOut(definition, 'A B')).map(([x, , width]) => [x, width])).toEqual([[0, 200], [200, 200], [100, 100], [200, 100]]);
});

test('rows of rows are filled so that the boxes are as large as can be', () => {
  const definition = box('grid', algorithm('snake'), constraints('type="w" for="ch" ptType="node" refType="w"', 'type="h" for="ch" ptType="node" refType="w" refFor="ch" refPtType="node" fact="0.5"'), each('ch', 'node', text('one')));
  expect(frames(layOut(definition, 'A B C D', 400, 200))).toEqual([[0, 0, 200, 100], [200, 0, 200, 100], [0, 100, 200, 100], [200, 100, 200, 100]]);
  expect(frames(layOut(definition, 'A B C', 400, 200))[2]).toEqual([100, 100, 200, 100]);
});

// ---- what constraints say ----

test('a least size counts only where nothing says how large, and lengths are in millimeters', () => {
  const definition = box('all', algorithm('composite'), constraints('type="l" for="ch" forName="one" val="10"', 'type="r" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" val="10"', 'type="w" for="ch" forName="one" refType="h" refFor="ch" refForName="one" op="gte"'), each('ch', 'node', text('one')));
  const [[x, , width, height] = []] = frames(layOut(definition, 'A'));
  expect([x, width, height]).toEqual([14, 372, 28]); // from 28 to 400, and all of it in the middle
});

test('a height tied to the width takes the width along where it is limited', () => {
  const definition = box('all', algorithm('composite'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" refType="w" refFor="ch" refForName="one" op="equ"', 'type="h" for="ch" forName="one" refType="h" op="lte"'), each('ch', 'node', text('one')));
  expect(frames(layOut(definition, 'A'))[0]!.slice(2)).toEqual([200, 200]);
});

test('a box that stands askew has room in its place with its corners', () => {
  const definition = box('all', algorithm('composite'), constraints('type="w" for="ch" forName="one" refType="h"'), box('one', algorithm('sp'), '<dgm:shape type="rect" rot="45"/>'));
  const [[, , width, height] = []] = frames(layOut(definition, 'A'));
  expect([width, height]).toEqual([141, 141]);
});

// ---- letters ----

const LETTERS = ['type="primFontSz" for="ch" ptType="node" op="equ" val="65"', 'type="w" for="ch" forName="one" refType="w" fact="0.5"'];

test('letters are as large as the fullest box allows, and alike in all', () => {
  const definition = box('row', algorithm('lin'), constraints(...LETTERS), each('ch', 'node', text('one', SHRINKS)));
  const [short, long] = sizes(layOut(definition, 'A Abcdefghijklmnop'));
  expect(short).toBe(long);
  expect(long).toBeLessThan(40);
  expect(sizes(layOut(definition, 'A B'))).toEqual([65, 65]);
});

test('a box for text that does not say whose has that of its own point, one that says so has none', () => {
  const definition = box('row', algorithm('lin'), each('ch', 'node', box('one', algorithm('tx'), RECT), box('two', algorithm('tx'), RECT, '<dgm:presOf/>')));
  expect(layOut(definition, 'A B').map(words)).toEqual(['A', '', 'B', '']);
});

test('letters of a size that the text says itself stay, and margins go by them, but not heights', () => { // 0001-pptx.pptx, vList2
  const margin = constraints('type="tMarg" refType="primFontSz" fact="0.3"');
  const definition = box('column', algorithm('lin', { linDir: 'fromT' }), constraints('type="primFontSz" for="ch" forName="one" val="20"', 'type="h" for="ch" forName="one" refType="primFontSz" refFor="ch" refForName="one"'), each('ch', 'node', text('one', margin, SHRINKS)));
  for (const [own, size] of [[' sz="1000"', 10], ['', 20]] as const) {
    const [{ frame, body } = {} as Shape] = layOut(definition, 'A', 400, 200, { A: own });
    isNear(frame!.height, 20 * 72 / 25.4); // so many millimeters as the layout's letters have points
    isNear(body!.insetTop, 0.3 * size);
  }
});

test('a box whose text has no room becomes the larger part of its width that a rule allows, but not larger than its row', () => { // 0001-pptx.pptx, process1
  const height = constraints('type="h" refType="w" fact="0.3"'), rule = rules('type="h" fact="0.9"'), long = 'M'.repeat(40);
  const heightIn = (high: number, words: string, sized = ' sz="2000"'): number =>
    layOut(box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="primFontSz" for="ch" forName="one" val="20"'), each('ch', 'node', text('one', height, rule))), words, 200, high, { [words]: sized })[0]!.frame!.height;
  isNear(heightIn(400, 'A'), 60);
  isNear(heightIn(400, long), 180);
  isNear(heightIn(100, long), 100);
});

test('what is below the point of a box has bullets and smaller letters', () => {
  const definition = box('one', algorithm('tx'), RECT, '<dgm:presOf axis="desOrSelf" ptType="node"/>', constraints('type="primFontSz" val="40"'), SHRINKS);
  const [shape] = layOut(box('all', algorithm('composite'), each('ch', 'node', definition)), 'A(B C)');
  expect(words(shape!)).toBe('A|B|C');
  expect(sizes([shape!])).toEqual([40, 31, 31]);
  const [first, second] = shape!.text!.blocks.filter(isParagraph);
  expect(second!.props).toMatchObject({ bullet: { type: 'character', text: '•' }, indentStart: 22.5, indentFirst: -22.5 });
  expect(first!.props).toMatchObject({ bullet: { type: 'none' }, align: 'start' });
});

test('a box may be about a point below its own, and what is below that has bullets then', () => {
  const definition = box('one', algorithm('tx'), RECT, '<dgm:presOf axis="ch desOrSelf" ptType="node node" cnt="1 0"/>', constraints('type="primFontSz" val="40"'), SHRINKS);
  const [shape] = layOut(definition, 'A(B C)');
  expect(words(shape!)).toBe('A|B|C');
  expect(sizes([shape!])).toEqual([40, 31, 31]);
  expect(shape!.text!.blocks.filter(isParagraph).map(({ props }) => props.bullet?.type)).toEqual(['none', 'character', 'character']);
});

test('a box that somebody moved goes by parts of the size that it had before somebody changed that', () => {
  const definition = box('all', algorithm('composite'), constraints('type="w" for="ch" forName="one" refType="h" fact="0.5"', 'type="h" for="ch" forName="one" refType="h" fact="0.4"'), each('ch', 'node', text('one')));
  const boxWith = (...hand: readonly string[]) => layOut(definition, 'A', 400, 200, {}, {}, hand.map((one) => `presAssocID="A" presName="one" ${one}`))[0]!.frame!;
  const plain = boxWith(), changed = boxWith('custScaleY="50000" custLinFactY="25000"');
  isNear(plain.height, 80);
  isNear(changed.height, 40);
  isNear(changed.y - plain.y, 20 + 20); // it becomes smaller about its middle
});

test('along a row a box is moved by parts of the next one, the last by those of the one before, and elsewhere of itself', () => { // 60810.pptx, 0015-pptx.pptx
  const sizes = constraints('type="w" for="ch" forName="one" refType="w" fact="0.4"', 'type="w" for="ch" forName="space" refType="w" fact="0.1"', 'type="h" for="ch" forName="one" refType="h" fact="0.5"');
  const row = (kind: string): string => box('row', algorithm(kind), sizes, each('ch', 'node', text('one'), next(box('space', algorithm('sp')))));
  const moved = (definition: string, settings: string): number[] => {
    const [before, after] = [undefined, [`presAssocID="A" presName="one" ${settings}`]].map((hand) => layOut(definition, 'A', 400, 200, {}, {}, hand)[0]!.frame!);
    return [after!.x - before!.x, after!.y - before!.y].map(Math.round);
  };
  const hand = 'custLinFactNeighborX="50000" custLinFactNeighborY="10000"';
  expect(moved(row('lin'), hand)).toEqual([20, 10]); // the space after it is 40 wide, and it is 100 high itself
  expect(moved(row('composite'), hand)).toEqual([80, 10]);
});

test('a box that somebody made wider than its column stands out of it, and the column stays as it is', () => { // 60810.pptx, lProcess2
  const column = box('column', algorithm('lin', { linDir: 'fromT' }), constraints('type="w" for="ch" forName="one" refType="w" fact="0.5"', 'type="h" for="ch" forName="one" refType="h" fact="0.3"'), each('ch', 'node', text('one')));
  const definition = box('all', algorithm('composite'), constraints('type="w" for="ch" forName="column" refType="w" fact="0.4"', 'type="l" for="ch" forName="column" refType="w" fact="0.3"'), column);
  const [first, second] = frames(layOut(definition, 'A B', 400, 200, {}, {}, ['presAssocID="A" presName="one" custScaleX="250000"']));
  expect(first).toEqual([100, 40, 200, 60]);
  expect(second).toEqual([160, 100, 80, 60]);
});

test('an arrow that somebody turned or made longer does so about its middle, and the boxes stay in their places', () => { // 0004-pptx.pptx, 0094-pptx.pptx
  const arrow = box('line', algorithm('conn'), '<dgm:shape type="conn"/>', constraints('type="h" val="5"'));
  const row = box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="w" for="ch" forName="line" refType="w" refFor="ch" refForName="one" fact="0.4"'), each('ch', 'node', text('one'), next(arrow)));
  const [plain, changed] = [undefined, ['presAssocID="A-s" presName="line" custAng="5400000" custScaleX="150000"']].map((hand) => layOut(row, 'A B', 400, 200, {}, {}, hand));
  const isArrow = (shape: Shape): boolean => words(shape) === '', middleOf = ({ frame }: Shape): number => frame!.x + frame!.width / 2;
  const [before, after] = [plain!.find(isArrow)!, changed!.find(isArrow)!];
  isNear(after.frame!.width, 1.5 * before.frame!.width); isNear(middleOf(after), middleOf(before));
  expect(after.frame!.rotation).toBe(90);
  expect(frames(changed!.filter((shape) => !isArrow(shape)))).toEqual(frames(plain!.filter((shape) => !isArrow(shape))));
});

test('an arrow of a shape that is turned itself has that turn besides, and is as long as the space between', () => { // tdf84205.pptx, bProcess2
  const arrowOf = (rot: string): Frame => {
    const arrow = box('line', algorithm('conn'), `<dgm:shape type="triangle"${rot}/>`, constraints('type="h" val="10"'));
    const row = box('row', algorithm('lin'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="w" for="ch" forName="line" refType="w" refFor="ch" refForName="one" fact="0.4"'), each('ch', 'node', text('one'), next(arrow)));
    return layOut(row, 'A B', 400, 200).find((shape) => words(shape) === '')!.frame!;
  };
  const [plain, own] = [arrowOf(''), arrowOf(' rot="90"')];
  expect([own.rotation, own.width, own.height]).toEqual([90, plain.height, plain.width]);
  isNear(own.x + own.width / 2, plain.x + plain.width / 2);
});

test('boxes that turn with the circle stand side by side with their inner corners, and as far apart as they are to be', () => { // smartart-rotation.pptx, arrow5
  const middlesOf = (apart: number): number[] => {
    const circle = box('circle', algorithm('cycle', { rotPath: 'alongPath' }), constraints('type="w" for="ch" refType="w"', 'type="h" for="ch" refType="w"', `type="sibSp" refType="w" refFor="ch" refForName="one" fact="${apart}"`), each('ch', 'node', text('one')));
    const shapes = layOut(circle, 'A B C D', 300, 300), [first, , third] = shapes.map(({ frame }) => frame!);
    expect(shapes.map(({ frame }) => frame!.rotation ?? 0)).toEqual([0, 90, 180, 270]);
    return [first!.width, third!.y - first!.y];
  };
  const [side, across] = middlesOf(0), [narrow, closer] = middlesOf(-0.4);
  isNear(across!, 2 * side!); // four of them leave a square in the middle that is as large as they are
  isNear(closer!, 1.6 * narrow!);
});

test('a limit to the height of a box counts for its text, or for the box if its text does not shrink', () => { // fill-color-list.pptx, hList1
  const upper = text('upper', constraints('type="h" refType="w" op="lte" fact="0.2"'), rules('type="h" val="INF"')), lower = box('lower', algorithm('sp'), RECT);
  const list = box('list', algorithm('composite'), constraints('type="primFontSz" for="ch" forName="upper" val="40"', 'type="h" for="ch" forName="upper" refType="primFontSz" refFor="ch" refForName="upper" fact="1"',
    'type="t" for="ch" forName="lower" refType="h" refFor="ch" refForName="upper"', 'type="h" for="ch" forName="lower" val="10"'), rules('type="primFontSz" for="ch" forName="upper" val="5"'), each('ch', 'node', upper, lower));
  const [first, second] = frames(layOut(list, 'A', 200, 300, { A: ' sz="1000"' }));
  isNear(first![3]!, 40); // a fifth of the width
  isNear(second![1]! - first![1]!, 40); // and the next box begins there
  const tall = frames(layOut(list, 'A', 200, 300, { A: ' sz="6000"' }))[0]!;
  expect(tall[3]).toBeGreaterThan(60); // unless the text needs more
});

test('an arrow to a part that the next box does not have leads to that box, not to such a part elsewhere', () => { // tdf84205.pptx, bProcess2
  const arrow = box('line', algorithm('conn', { srcNode: 'part', dstNode: 'part' }), '<dgm:shape type="conn"/>', constraints('type="h" val="5"'));
  const inner = box('group', algorithm('composite'), constraints('type="w" for="ch" forName="part" refType="w"', 'type="h" for="ch" forName="part" refType="h"'), text('part'));
  const either = `<dgm:choose name="which"><dgm:if name="last" axis="self" ptType="node" func="revPos" op="equ" val="1">${text('one')}</dgm:if><dgm:else name="others">${inner}</dgm:else></dgm:choose>`;
  const row = box('row', algorithm('lin'), constraints('type="w" for="ch" ptType="node" refType="w"', 'type="w" for="ch" forName="line" refType="w" fact="0.4"'), each('ch', 'node', either, next(arrow).replace(' hideLastTrans="0"', '')));
  const shapes = layOut(row, 'A B C', 400, 200), arrows = shapes.filter((shape) => words(shape) === ''), boxes = shapes.filter((shape) => words(shape) !== '');
  expect(arrows.map(({ frame }) => boxes.filter((one) => one.frame!.x < frame!.x).length)).toEqual([1, 2]);
  expect(arrows.map(({ frame }) => frame!.rotation ?? 0)).toEqual([0, 0]);
});

test('what is in a composite stands in its middle, whatever room an empty row beside it has', () => { // 0015-pptx.pptx, hierarchy6
  const all = 'type="w" for="ch" refType="w"', group = box('group', algorithm('composite', { vertAlign: 'mid' }), constraints(all, 'type="h" for="ch" forName="empty" refType="h"', 'type="h" for="ch" forName="one" refType="h" fact="0.5"'), text('one'), box('empty', algorithm('lin')));
  expect(frames(layOut(group, 'A', 400, 200))).toEqual([[0, 50, 400, 100]]);
  const alone = group.replace('</dgm:layoutNode></dgm:layoutNode>', `${box('line', algorithm('conn'), '<dgm:shape type="conn"/>')}</dgm:layoutNode></dgm:layoutNode>`);
  expect(alone).not.toBe(group);
  expect(frames(layOut(alone, 'A', 400, 200))).toEqual([[0, 50, 400, 100]]);
});

test('a composite in a row has room for what somebody made larger in it, but only along the row', () => { // GeomLec1.pptx, vList3
  const group = box('group', algorithm('composite'), constraints('type="h" for="ch" forName="one" refType="h"', 'type="w" for="ch" forName="one" refType="w" fact="0.5"'), text('one'));
  const column = box('column', algorithm('lin', { linDir: 'fromT' }), constraints('type="h" for="ch" forName="group" refType="h"', 'type="w" for="ch" forName="group" refType="w"'), each('ch', 'node', group));
  expect(frames(layOut(column, 'A B C', 400, 200, {}, {}, ['presAssocID="B" presName="one" custScaleY="200000" custScaleX="150000"'])).map(([, y, , height]) => [y, height])).toEqual([[0, 50], [50, 100], [150, 50]]);
});

test('a column in a box of a row gives way by itself, whoever has said how large the spaces in it are', () => { // 60810.pptx, lProcess2
  const inner = box('inner', algorithm('lin', { linDir: 'fromT' }), each('ch', 'node', text('two'), next(box('space', algorithm('sp')))));
  const group = box('group', algorithm('composite'), constraints('type="h" for="des" forName="two" refType="h"'), box('back', algorithm('sp'), RECT), inner);
  const definition = box('row', algorithm('lin'), constraints('type="h" for="ch" forName="group" refType="h"', 'type="h" for="des" forName="space" refType="h" fact="0.5"'), each('ch', 'node', group));
  expect(frames(layOut(definition, 'A(B C)')).map(([, y, , height]) => [y, height])).toEqual([[0, 200], [0, 67], [100, 67]]);
});

test('a point with a formula is there twice, and counts once', () => { // tdf131553.pptx
  const definition = box('row', algorithm('lin'), each('ch', 'node', text('one'))), context = { package: parts, source: 'data', media: new MediaReader(parts) };
  const twice = data('A B').replace(/<dgm:pt modelId="A">.*?<\/dgm:pt>/, (one) => `<mc:AlternateContent><mc:Choice Requires="a14">${one}</mc:Choice><mc:Fallback>${one}</mc:Fallback></mc:AlternateContent>`);
  const shapes = layOutDiagram({ data: parseXml(twice), layout: parseXml(`<dgm:layoutDef>${definition}</dgm:layoutDef>`), context }, 400, 200, environment);
  expect(shapes.map(words)).toEqual(['A', 'B']);
});

test('a transition that is asked for although it is the last shows what is asked of it', () => {
  const last = '<dgm:forEach axis="ch" ptType="sibTrans" hideLastTrans="0"><dgm:forEach axis="self">', repeated = `${last}${box('between', algorithm('sp'), RECT)}</dgm:forEach></dgm:forEach>`;
  expect(layOut(box('row', algorithm('lin'), repeated), 'A B')).toHaveLength(2);
});

// ---- around a middle, in trees, in pyramids ----

test('boxes around a middle are joined by the circle on which they stand', () => {
  const connection = box('line', algorithm('conn', { dim: '1D', connRout: 'curve', begPts: 'ctr', endPts: 'ctr', endSty: 'noArr' }), '<dgm:shape type="conn"/>', constraints('type="begPad"', 'type="endPad"'));
  const definition = box('circle', algorithm('cycle'), constraints('type="w" for="ch" forName="one" val="10"', 'type="h" for="ch" forName="one" val="10"', 'type="sibSp" val="20"', 'type="diam" for="ch" forName="line" refType="diam"'),
    each('ch', 'node', box('one', algorithm('sp'), '<dgm:shape type="ellipse"/>'), next(connection)));
  const shapes = layOut(definition, 'A B C D', 400, 400), round = shapes.filter(({ geometry }) => geometry && 'preset' in geometry), arcs = shapes.filter(({ geometry }) => geometry && 'custom' in geometry);
  const middles = round.map(({ frame }) => [frame!.x + frame!.width / 2, frame!.y + frame!.height / 2]), [top, right, bottom, left] = middles;
  isNear(top![0], 200); isNear(right![1], 200); isNear(bottom![0], 200); isNear(left![1], 200);
  const radius = 200 - top![1]!;
  isNear(2 * radius * Math.sin(Math.PI / 4), 30 * 72 / 25.4); // from one to the next: its size and the space
  expect(arcs.length).toBeGreaterThanOrEqual(3);
  isNear(arcs[0]!.frame!.width, 2 * radius);
});

const SQUARES = constraints('type="w" for="ch" forName="one" val="10"', 'type="h" for="ch" forName="one" val="10"', 'type="sibSp" val="20"');
const MM = 72 / 25.4;

test('a space that has a size has its place on the circle as well', () => { // 0064-pptx.pptx, cycle1
  const space = box('space', algorithm('sp')), sized = constraints(...['one', 'space'].flatMap((name) => ['w', 'h'].map((type) => `type="${type}" for="ch" forName="${name}" val="10"`)));
  const angles = (...said: readonly string[]): number[] => {
    const shapes = layOut(box('circle', algorithm('cycle'), ...said, each('ch', 'node', space, text('one'))), 'A B C D', 400, 400).map(({ frame }) => frame!);
    const middle = (shapes[0]!.x + shapes[2]!.x) / 2, upright = (shapes[0]!.y + shapes[2]!.y) / 2;
    return shapes.map(({ x, y }) => Math.round((Math.atan2(x - middle, upright - y) * 180) / Math.PI));
  };
  expect(angles(sized)).toEqual([45, 135, -135, -45]);
  expect(angles(SQUARES)).toEqual([0, 90, 180, -90]);
});

test('boxes on a circle stand apart from outline to outline', () => { // 0004-pptx.pptx, cycle3
  const shapes = layOut(box('circle', algorithm('cycle'), SQUARES, each('ch', 'node', text('one'))), 'A B C D', 400, 400).map(({ frame }) => frame!);
  isNear(Math.hypot(shapes[1]!.x - shapes[0]!.x, shapes[1]!.y - shapes[0]!.y), (10 * Math.SQRT2 + 20) * MM); // corner to corner
});

test('a box on a circle that somebody moved is further out and further along, by half the way to the next', () => { // 0025-pptx.pptx, radial1
  const definition = box('circle', algorithm('cycle'), SQUARES, each('ch', 'node', text('one')));
  const middles = (...hand: readonly string[]): number[][] => layOut(definition, 'A B C D', 600, 600, {}, {}, hand).map(({ frame }) => [frame!.x + frame!.width / 2 - 300, frame!.y + frame!.height / 2 - 300]);
  const [[, top = 0] = []] = middles(), [moved, next] = middles('presAssocID="A" presName="one" custRadScaleRad="150000" custRadScaleInc="100000"');
  isNear(moved![0], -1.5 * top * Math.SQRT1_2); isNear(moved![1], 1.5 * top * Math.SQRT1_2); // at 45 degrees
  isNear(next![0], -top); isNear(next![1], 0);
});

test('an arrow along the circle goes from outline to outline, a long one around from one side of a box to the other', () => { // 0064-pptx.pptx, 0004-pptx.pptx
  const arrow = (settings: Readonly<Record<string, string>>, ...said: readonly string[]): string =>
    box('line', algorithm('conn', settings), '<dgm:shape type="conn"/>', constraints('type="begPad"', 'type="endPad"', 'type="stemThick" val="1"', 'type="wArH" val="1"', 'type="hArH" val="2"', ...said));
  const circle = (content: string, ...said: readonly string[]): readonly Shape[] => layOut(
    box('circle', algorithm('cycle'), SQUARES, constraints(...said), content), 'A B C D', 400, 400).filter((shape) => shape.geometry && 'preset' in shape.geometry && /ircularArrow$/.test(shape.geometry.preset));
  const radius = ((10 * Math.SQRT2 + 20) / Math.SQRT2) * MM, half = 5 * MM, edge = (Math.asin(half / radius) * 180) / Math.PI;
  const adjusted = ({ geometry }: Shape): Readonly<Record<string, number>> => (geometry && 'preset' in geometry ? geometry.adjust ?? {} : {});

  const [short] = circle(each('ch', 'node', text('one'), next(arrow({ connRout: 'curve', begPts: 'radial', endPts: 'radial' }))), 'type="diam" for="ch" forName="line" refType="diam"');
  isNear(short!.frame!.x + short!.frame!.width / 2, 200); isNear(short!.frame!.y + short!.frame!.height / 2, 200);
  isNear(adjusted(short!)['adj4']! / 60000, 270 + edge);

  // Its circle goes by the one on which the boxes stand by way of a number of its own.
  const long = arrow({ connRout: 'longCurve', begPts: 'midR', endPts: 'midL', dstNode: 'first' }, 'type="userA"', 'type="diam" refType="userA" fact="1.5"');
  const nodes = `<dgm:forEach axis="ch" ptType="node" cnt="1">${text('first')}${next(long)}</dgm:forEach><dgm:forEach axis="ch" ptType="node" st="2">${text('one')}</dgm:forEach>`;
  const alike = ['w', 'h'].map((type) => `type="${type}" for="ch" forName="first" val="10"`);
  const [around] = circle(nodes, 'type="userA" for="ch" forName="line" refType="diam" fact="-1"', ...alike), { x, y, width, height } = around!.frame!;
  isNear(width, 3 * radius + 2 * 0.65 * 2 * MM);
  expect(y + height / 2).toBeGreaterThan(200 - radius); // below the first box
  isNear(x + width / 2, 200);
  expect(around!.geometry).toMatchObject({ preset: 'circularArrow' });
  const straight = arrow({ begPts: 'midR', endPts: 'midL' });
  expect(layOut(box('row', algorithm('lin'), each('ch', 'node', text('one'), next(straight))), 'A')).toHaveLength(1); // to itself
});

const TREE = (() => {
  const line = box('line', algorithm('conn', { dim: '1D', connRout: 'bend', begPts: 'bCtr', endPts: 'tCtr', endSty: 'noArr' }), '<dgm:shape type="conn"/>', constraints('type="begPad"', 'type="endPad"'));
  const level = (name: string, inner: string): string => box(name, algorithm('hierRoot', { hierAlign: 'tCtrCh' }), text('one'), inner);
  const group = (inner: string): string => box('group', algorithm('hierChild', { linDir: 'fromL' }), each('ch', 'nonAsst', line, inner));
  const assistants = box('helpers', algorithm('hierChild', { linDir: 'fromL', secLinDir: 'fromT' }), each('ch', 'asst', level('helper', '')));
  return box('tree', algorithm('hierChild', { linDir: 'fromL' }), constraints('type="w" for="des" forName="one" refType="w"', 'type="h" for="des" forName="one" refType="w" refFor="des" refForName="one" fact="0.5"', 'type="sp" for="des" refType="h" refFor="des" refForName="one" fact="0.4"', 'type="sibSp" for="des" refType="w" refFor="des" refForName="one" fact="0.2"'),
    each('ch', 'node', level('root', `${group(level('child', ''))}${assistants}`)));
})();

test('around a box in the middle, lines go from that to each of the others, straight between their outlines', () => {
  const round = (name: string): string => box(name, algorithm('tx'), '<dgm:shape type="ellipse"/>', SELF), line = box('line', algorithm('conn', { dim: '1D', begSty: 'noArr', endSty: 'noArr' }), constraints('type="begPad"', 'type="endPad"'));
  const definition = box('circle', algorithm('cycle', { ctrShpMap: 'fNode' }), constraints(...['middle', 'one'].flatMap((name) => ['w', 'h'].map((type) => `type="${type}" for="ch" forName="${name}" val="10"`)), 'type="sp" val="10"'),
    `<dgm:forEach axis="ch" ptType="node" cnt="1">${round('middle')}${each('ch', 'all', each('self', 'parTrans', line), each('self', 'node', round('one')))}</dgm:forEach>`);
  const shapes = layOut(definition, 'A(B C D)', 400, 400), middleOf = ({ frame }: Shape): number[] => [frame!.x + frame!.width / 2, frame!.y + frame!.height / 2], lines = shapes.filter((shape) => !words(shape));
  const [x = 0, y = 0] = middleOf(shapes.find((shape) => words(shape) === 'A')!);
  expect(lines).toHaveLength(3);
  // The middle of each is on the way between the two.
  shapes.filter((shape) => 'BCD'.includes(words(shape)) && words(shape)).forEach((shape, i) => {
    const [ox = 0, oy = 0] = middleOf(shape), [lx, ly] = middleOf(lines[i]!);
    isNear(lx, (x + ox) / 2); isNear(ly, (y + oy) / 2);
  });
});

test('a box of a tree is above the middle of those below it, and lines go from one to the others', () => {
  const shapes = layOut(TREE, 'A(B C)', 400, 400), of = (name: string): Shape => shapes.find((shape) => words(shape) === name)!, middle = (name: string): number => of(name).frame!.x + of(name).frame!.width / 2;
  isNear(middle('A'), (middle('B') + middle('C')) / 2);
  isNear(of('B').frame!.y - of('A').frame!.y - of('A').frame!.height, of('A').frame!.height * 0.4);
  isNear(of('C').frame!.x - of('B').frame!.x - of('B').frame!.width, of('A').frame!.width * 0.2);
  const lines = shapes.filter(({ geometry }) => geometry && 'custom' in geometry);
  expect(lines).toHaveLength(2);
  isNear(lines[0]!.frame!.y, of('A').frame!.y + of('A').frame!.height);
  isNear(lines[0]!.frame!.x, middle('B'));
});

test('lines go with a box that somebody moved or made larger, by way of the place beside it that moves with it', () => { // n819614.pptx, orgChart1
  const line = box('line', algorithm('conn', { dim: '1D', connRout: 'bend', begPts: 'bCtr', endPts: 'tCtr', srcNode: 'spot', endSty: 'noArr' }), '<dgm:shape type="conn"/>', constraints('type="begPad"', 'type="endPad"'));
  const spot = '<dgm:layoutNode name="spot" moveWith="one"><dgm:alg type="sp"/><dgm:shape type="rect" hideGeom="1"/></dgm:layoutNode>';
  const head = box('head', algorithm('composite'), constraints('type="w" for="ch" forName="one" refType="w"', 'type="h" for="ch" forName="one" refType="h"', 'type="w" for="ch" forName="spot" refType="w" refFor="ch" refForName="one" fact="0.2"', 'type="h" for="ch" forName="spot" refType="h" refFor="ch" refForName="one"', 'type="l" for="ch" forName="spot"', 'type="t" for="ch" forName="spot"'), text('one'), spot);
  const level = (inner: string): string => box('level', algorithm('hierRoot', { hierAlign: 'tCtrCh' }), head, inner);
  const definition = box('tree', algorithm('hierChild', { linDir: 'fromL' }), constraints('type="w" for="des" forName="head" val="40"', 'type="h" for="des" forName="head" val="10"', 'type="sp" for="des" forName="level" val="10"'),
    each('ch', 'node', level(box('group', algorithm('hierChild', { linDir: 'fromL' }), each('ch', 'nonAsst', line, level(''))))));
  const drawn = (...hand: readonly string[]) => {
    const shapes = layOut(definition, 'A(B)', 600, 400, {}, {}, hand), of = (name: string) => shapes.find((shape) => words(shape) === name)!.frame!;
    const { frame } = shapes.find(({ geometry }) => geometry && 'custom' in geometry)!, [above, below] = [of('A'), of('B')];
    // Where the line begins, seen from the box above, and where it ends, seen from the middle of the other.
    const ends = [frame!.x, frame!.x + frame!.width], begins = above.x + above.width * 0.1, middle = below.x + below.width / 2;
    isNear(Math.min(...ends), Math.min(begins, middle)); isNear(Math.max(...ends), Math.max(begins, middle));
    isNear(frame!.y, above.y + above.height); isNear(frame!.y + frame!.height, below.y);
  };
  drawn();
  drawn('presAssocID="A" presName="one" custLinFactNeighborX="50000" custLinFactNeighborY="-50000"');
  drawn('presAssocID="B" presName="one" custLinFactNeighborX="50000"');
  drawn('presAssocID="A" presName="one" custScaleX="200000" custScaleY="150000" custLinFactNeighborX="-30000"');
});

test('assistants stand on both sides of the line, above the others', () => {
  const shapes = layOut(TREE, 'A(B C* D*)', 400, 400), y = (name: string): number => shapes.find((shape) => words(shape) === name)!.frame!.y;
  expect(y('C')).toBeCloseTo(y('D'));
  expect(y('A')).toBeLessThan(y('C'));
  expect(y('C')).toBeLessThan(y('B'));
});

test('the levels of a pyramid become wider, and are as steep as the whole', () => {
  const level = box('step', algorithm('composite', { horzAlign: 'none' }), constraints('type="w" for="ch" forName="level" val="1"'), box('level', algorithm('sp'), '<dgm:shape type="trapezoid"/>', SELF));
  const shapes = layOut(box('all', algorithm('pyra', { linDir: 'fromB', txDir: 'fromT', pyraLvlNode: 'level' }), each('ch', 'node', level)), 'A B', 400, 200);
  expect(frames(shapes)).toEqual([[100, 0, 200, 100], [0, 100, 400, 100]]);
  expect(shapes[0]!.geometry).toEqual({ preset: 'trapezoid', adjust: { adj: 100000 } });
});

test('text stays upright in a box that is turned, and the arrows between boxes point the way', () => {
  const turned = box('one', algorithm('tx'), '<dgm:shape type="rect" rot="90"/>', SELF);
  const arrow = box('arrow', algorithm('conn', { begPts: 'auto', endPts: 'auto' }), '<dgm:shape type="conn"/>', constraints('type="h" val="5"'));
  const definition = box('column', algorithm('lin', { linDir: 'fromT' }), constraints('type="h" for="ch" forName="one" refType="h" fact="0.3"', 'type="h" for="ch" forName="arrow" refType="h" fact="0.2"', 'type="w" for="ch" forName="one" refType="h" fact="0.3"'),
    each('ch', 'node', turned, next(arrow)));
  const [first, between] = layOut(definition, 'A B');
  expect(first).toMatchObject({ frame: { rotation: 90 }, textFrame: { rotation: 270 } });
  expect(between).toMatchObject({ geometry: { preset: 'rightArrow' }, frame: { rotation: 90 } });
});

// ---- looks ----

const styleOf = (index: number): string => ['ln', 'fill', 'effect'].map((kind) => `<a:${kind}Ref idx="${index}"><a:scrgbClr r="0" g="0" b="0"/></a:${kind}Ref>`).join('');

test('boxes have the colors of their label one after the other, lines without what the theme makes of them', () => {
  const colors = parseXml(`<dgm:colorsDef><dgm:styleLbl name="node1"><dgm:fillClrLst meth="repeat"><a:schemeClr val="accent2"/><a:schemeClr val="accent3"/></dgm:fillClrLst>
    <dgm:linClrLst><a:schemeClr val="accent5"/></dgm:linClrLst></dgm:styleLbl></dgm:colorsDef>`);
  const style = parseXml(`<dgm:styleDef><dgm:styleLbl name="node1"><dgm:style>${styleOf(1)}<a:fontRef idx="minor"/></dgm:style></dgm:styleLbl></dgm:styleDef>`);
  const looks = readLooks(colors, style, environment.colors), [first, second] = [looks.of('node1', 0, 2), looks.of('unknown', 1, 2)];
  expect([first, second].map((look) => look.style?.fill)).toEqual([{ index: 1, color: { theme: 'accent2' } }, { index: 1, color: { theme: 'accent3' } }]);
  expect(first.line).toEqual({ fill: { type: 'solid', color: { theme: 'accent5' } } });
  expect(readLooks(colors, undefined, environment.colors).of('node1', 0, 1).line).toBeUndefined();
});

test('a text beside the shape it belongs to has the color of its own box', () => {
  const label = (name: string, text: string): string => `<dgm:styleLbl name="${name}"><dgm:txFillClrLst><a:schemeClr val="${text}"/></dgm:txFillClrLst></dgm:styleLbl>`;
  const style = `<dgm:styleDef><dgm:styleLbl name="node1"><dgm:style>${styleOf(1)}<a:fontRef idx="minor"/></dgm:style></dgm:styleLbl></dgm:styleDef>`;
  const picture = '<dgm:layoutNode name="card" styleLbl="node1">' + algorithm('sp') + RECT + SELF + '</dgm:layoutNode>', caption = '<dgm:layoutNode name="words" styleLbl="plain">' + algorithm('tx') + '<dgm:shape type="rect" hideGeom="1"/>' + SELF + '</dgm:layoutNode>';
  const shapes = layOut(box('row', algorithm('lin'), each('ch', 'node', box('pair', algorithm('composite'), picture, caption))), 'A', 400, 200, {}, {}, undefined, { colors: `<dgm:colorsDef>${label('node1', 'lt1')}${label('plain', 'dk1')}</dgm:colorsDef>`, style });
  expect(shapes.map((shape) => [words(shape), shape.style?.font?.color])).toEqual([['A', { theme: 'dk1' }]]);
});

test('editing a saved caption uses its shape, while the fresh layout puts the text in the card', () => {
  const picture = box('card', algorithm('sp'), RECT, SELF), caption = box('words', algorithm('tx'), '<dgm:shape type="rect" hideGeom="1"/>', SELF);
  const layout = box('row', algorithm('lin'), each('ch', 'node', box('pair', algorithm('composite'), picture, caption)));
  const part = (source: string) => ({ type: 'application/xml', data: new TextEncoder().encode(source) });
  const media = { data: part(data('A')), layout: part(`<dgm:layoutDef>${layout}</dgm:layoutDef>`) };
  const diagram = { type: 'diagram', id: 'd', parts: { data: 'data', layout: 'layout' } } as const;
  const shapes: Shape[] = [{ type: 'shape', id: 'd/card/A', text: richText() }, { type: 'shape', id: 'd/words/A', text: richText('A') }];
  expect([...pointsShown({ ...diagram, shapes }, media)]).toEqual([['d/words/A', ['A']]]);
  expect([...pointsShown({ ...diagram, shapes: shapes.map((shape) => ({ ...shape, text: richText() })) }, media)]).toEqual([['d/words/A', ['A']]]);
  expect([...pointsShown({ ...diagram, shapes: shapes.map((shape) => ({ ...shape, text: richText('A') })) }, media)]).toEqual([['d/card/A', ['A']]]);
  expect([...pointsShown(diagram, media)]).toEqual([['d/card/A', ['A']]]);
});

test('what somebody gave a point is the look of the box that shows it first, and not of one beside it', () => {
  const definition = box('row', algorithm('lin'), each('ch', 'node', text('one'), box('beside', algorithm('sp'), RECT)));
  const red = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:ln w="38100"/>', shapes = layOut(definition, 'A B', 400, 200, {}, { A: red });
  expect(shapes.map(({ fill }) => fill)).toEqual([{ type: 'solid', color: { rgb: 'FF0000' } }, undefined, undefined, undefined]);
  expect(shapes[0]!.line).toMatchObject({ width: 3 });
});

test('colors spread over all boxes are mixed between the two that are nearest', () => {
  const colors = parseXml('<dgm:colorsDef><dgm:styleLbl name="node1"><dgm:fillClrLst meth="span"><a:srgbClr val="FF0000"/><a:srgbClr val="0000FF"/></dgm:fillClrLst></dgm:styleLbl></dgm:colorsDef>');
  const style = parseXml(`<dgm:styleDef><dgm:styleLbl name="node1"><dgm:style>${styleOf(1)}</dgm:style></dgm:styleLbl></dgm:styleDef>`), looks = readLooks(colors, style, undefined);
  const [first, between, last] = [0, 1, 2].map((index) => looks.of('node1', index, 3).style?.fill?.color);
  expect([first, last]).toEqual([{ rgb: 'FF0000' }, { rgb: '0000FF' }]);
  expect(between).toMatchObject({ rgb: expect.stringMatching(/^([0-9A-F]{2})00\1$/) });
});

// ---- files that are not as they should be ----

test('nothing comes of a definition without boxes, or of no room', () => {
  expect(layOut('', 'A')).toEqual([]);
  expect(layOut(text('one'), 'A', 0, 0)).toEqual([]);
  expect(layOut(box('x', algorithm('nonsense'), each('nowhere', 'node', text('one'))), 'A B')).toEqual([]);
});

test('a definition that repeats itself without end comes to one', () => {
  const again = box('row', algorithm('lin'), '<dgm:forEach name="again" axis="self">', text('one'), box('row', algorithm('lin'), '<dgm:forEach ref="again" axis="self"/>'), '</dgm:forEach>');
  const start = performance.now();
  expect(layOut(again, 'A').length).toBeLessThan(5000);
  expect(performance.now() - start).toBeLessThan(5000);
});

test('hundreds of points do not take long', () => {
  const definition = box('row', algorithm('lin'), constraints(...LETTERS), rules('type="primFontSz" for="ch" ptType="node" val="5"'), each('ch', 'node', text('one', SHRINKS)));
  const start = performance.now();
  layOut(definition, Array.from({ length: 1000 }, (_, i) => `N${i}`).join(' '));
  layOut(TREE, `A(${Array.from({ length: 300 }, (_, i) => `N${i}`).join(' ')})`);
  expect(performance.now() - start).toBeLessThan(8000);
});
