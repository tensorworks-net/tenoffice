// Frames that shapes are put into and then go along with, and callouts, which say something about the shape that they point to.
import { group, shape, stencil, type Extras, type Given, type Part, type Shape } from './build.ts';
import { container, PLAIN } from './frame.ts';

const SIZE = [168, 108] as const, BAR = 22, UNLINED: Part = { ...PLAIN, align: 'center' };

// ---- callouts ----

// The handle has the name by which the end of a callout goes along with the shape that it is about.
const tip = (x: number, y: number): Extras => ({ controls: { Association: [x, y, 'What it is about'] }, user: CALLOUT, cells: { ObjType: 4, DisplayLevel: 25000, ShapePlaceStyle: 15 } });
const CALLOUT: Given = { msvStructureType: 'Callout', msvShapeCategories: 'DoNotContain' }, TIP = tip(22, 78), LEFT = tip(-22, 48);
const TURN = 'ATAN2(Controls.Association.Y-Height*0.5,Controls.Association.X-Width*0.5)', T = 'Sheet.1!Controls.Association', LEADER = '{Controls.Association} {Controls.Association.Y}';
// From the middle of the shape, behind it, so that it comes out where the tip is. `half`: how wide it is there, in inches.
const pointer = (half = 0.1): Part => ({ draw: `M{Width*0.5-${half}*SIN(Sheet.1!User.Turn)} {Height*0.5+${half}*COS(Sheet.1!User.Turn)}L{${T}} {${T}.Y}L{Width*0.5+${half}*SIN(Sheet.1!User.Turn)} {Height*0.5-${half}*COS(Sheet.1!User.Turn)}Z` });
const leader: Part = { fill: 'none', draw: `-M{Width*0.5} {Height*0.5}L{${T}} {${T}.Y}` };
const toward = (part: number, r: number): string => `O{Width*0.5+(${T}-Width*0.5)*${part}} {Height*0.5+(${T}.Y-Height*0.5)*${part}} ${r}`;
const about = (name: string, words: string, draw: string, parts: readonly Part[], more: Extras = {}): Shape => group(name, `callout,comment,note,speech,${words}`, [108, 54], parts, { draw, front: true, ...TIP, user: { ...CALLOUT, Turn: `=${TURN}` }, margin: [0, 0, 0, 26], ...more });

export default stencil('containers', [
  container('Container', 'heading,box around', SIZE),
  container('Round container', 'heading,rounded', SIZE, { draw: '-B0 0 168 108 8', keep: [8, BAR, 8, 8], head: { draw: `M8 0H160A8 8 0 0 1 168 8V${BAR}H0V8A8 8 0 0 1 8 0Z`, keep: [8, 8, 8, 0] } }),
  container('Plain container', 'border', SIZE, { head: PLAIN }),
  container('Dashed container', 'boundary,scope', SIZE, { head: PLAIN, dash: 2, round: 6 }),
  container('Folder', 'tab,package', SIZE, { draw: `-B0 ${BAR} 168 ${108 - BAR}`, keep: [72, BAR, 0, 0], head: { box: [0, 0, 72, BAR] } }),
  container('Container with a heading at the side', 'vertical heading', SIZE, { side: 'left' }),
  container('Container with a line', 'underlined heading', SIZE, { draw: [`-M0 ${BAR}H168`, '-M0 108H168'], head: { ...PLAIN, inset: 0 } }),
  container('Bracket container', 'square brackets', SIZE, { draw: ['-M10 0H0V108H10', '-M158 0H168V108H158'], keep: [10, BAR, 10, 0], head: UNLINED }),
  container('Tinted area', 'background,zone,highlight', SIZE, { draw: '+B0 0 168 108', line: 'none', fill: 'fill', round: 6, cells: { FillForegndTrans: 0.4 }, head: PLAIN }),

  about('Callout', 'balloon,box', 'B0 0 108 54', [pointer()]),
  about('Round callout', 'balloon,rounded', 'B0 0 108 54 8', [pointer()], { keep: [8, 8, 8, 8] }),
  about('Oval callout', 'balloon,ellipse', 'O54 27 54 27', [pointer(0.12)], { at: [14, 7, 80, 40] }),
  about('Thought callout', 'cloud,thinking,idea', 'M26 50A15 15 0 0 1 12 24A15 15 0 0 1 32 9A20 20 0 0 1 64 7A15 15 0 0 1 90 16A14 14 0 0 1 98 40A15 15 0 0 1 76 48A24 24 0 0 1 50 51A20 20 0 0 1 26 50Z', [{ draw: toward(0.99, 2.5) }, { draw: toward(0.84, 4) }, { draw: toward(0.68, 5) }], { at: [14, 10, 80, 34] }),
  about('Line callout', 'leader,label', 'B0 0 108 54', [leader]),
  about('Line callout with a dot', 'leader,label,pin', 'B0 0 108 54', [leader, { fill: 'line', line: 'none', draw: `O{${T}} {${T}.Y} 3` }]),
  shape('Side-line callout', 'callout,leader,bar,label', [108, 40], ['-M0 0V40', `-M0 20L${LEADER}`], { fill: 'none', align: 'left', points: '0 20', ...LEFT, margin: [24, 0, 0, 10], label: 'Note' }),
  shape('Underlined callout', 'callout,leader,label', [96, 24], ['-M0 24H96', `-M0 24L${LEADER}`], { fill: 'none', align: 'left', anchor: 'bottom', points: '0 24', ...LEFT, margin: [22, 0, 0, 22], label: 'Note' }),
  shape('Bracket callout', 'callout,leader,label,remark', [108, 40], ['-M8 0H0V40H8', `-M0 20L${LEADER}`], { keep: [8, 0, 0, 0], fill: 'none', align: 'left', points: '0 20', ...LEFT, margin: [24, 0, 0, 10], label: 'Note' }),
]);
