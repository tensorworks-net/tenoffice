// What stands above, below and beside something in small: scripts, the limits of sums, braces with a label.
import { isIntegral } from '../characters.ts';
import { isHiddenPart, partsOf, type GroupCharacter, type Limit, type Nary, type PreScript, type Row, type RowPath, type Script } from '../model.ts';
import { assemble, at, EMPTY, type Box, type Part } from './box.ts';
import { growAcross, growUp, largeOperator, letterBox } from './glyphs.ts';
import { atomsOf, edgeClasses, join, type Atom } from './row.ts';
import { argumentSize, constant, controlLook, cramped, inScript, sizeOf, type Setting } from './setting.ts';
import { isRelation, onAxis, part, type Built } from './structures.ts';

// ---- scripts ----

// How far superscripts are raised and subscripts lowered. By a letter that is always the same; by anything else it goes by
// its edges.
function shifts(base: Box, letters: boolean, sup: Box | undefined, sub: Box | undefined, setting: Setting): { readonly up: number; readonly down: number } {
  const usual = constant(setting, setting.cramped ? 'superscriptShiftUpCramped' : 'superscriptShiftUp');
  let up = Math.max(usual, letters ? 0 : base.ascent - constant(setting, 'superscriptBaselineDropMax'), sup ? sup.descent + constant(setting, 'superscriptBottomMin') : 0);
  let down = Math.max(constant(setting, 'subscriptShiftDown'), letters ? 0 : base.descent + constant(setting, 'subscriptBaselineDropMin'));
  if (sup && sub) {
    const lacking = constant(setting, 'subSuperscriptGapMin') - (up - sup.descent + down - sub.ascent);
    if (lacking > 0) {
      up += lacking / 2;
      down += lacking / 2;
    }
  } else if (sub) {
    down = Math.max(down, sub.ascent - constant(setting, 'subscriptTopMax'));
  }
  return { up, down };
}

// A part whose atoms are of interest too.
function openPart(row: Row, setting: Setting, path: RowPath): { readonly atoms: readonly Atom[]; readonly box: Box } {
  const own = argumentSize(row, setting), atoms = atomsOf(row, own, path);
  return { atoms, box: join(atoms, own, path) };
}
const isLetters = (atoms: readonly Atom[]): boolean => atoms.every(({ plain, sign }) => plain || sign !== undefined);

export function layScript(script: Script, setting: Setting, path: RowPath): Built {
  const { atoms, box: base } = openPart(script.base, setting, [...path, 0]);
  const parts = partsOf(script), sub = script.sub && part(script, 1, cramped(inScript(setting)), path);
  const sup = script.sup && part(script, parts.length - 1, inScript(setting), path);
  const { up, down } = shifts(base, isLetters(atoms), sup, sub, setting), lean = atoms.at(-1)?.box.correction ?? 0;
  const placed: Part[] = [at(base)];
  if (sub) placed.push(at(sub, base.width - lean, down));
  if (sup) placed.push(at(sup, script.alignScripts ? base.width - lean : base.width, -up));
  const whole = assemble(placed), { left = 'ordinary', right = 'ordinary' } = edgeClasses(atoms);
  return { box: { ...whole, width: whole.width + constant(setting, 'spaceAfterScript') }, left, right };
}

export function layPreScript(script: PreScript, setting: Setting, path: RowPath): Built {
  const { atoms, box: base } = openPart(script.base, setting, [...path, 2]);
  const sub = part(script, 0, cramped(inScript(setting)), path), sup = part(script, 1, inScript(setting), path);
  const { up, down } = shifts(base, isLetters(atoms), sup, sub, setting), width = Math.max(sub.width, sup.width) + constant(setting, 'spaceAfterScript');
  const { left = 'ordinary', right = 'ordinary' } = edgeClasses(atoms);
  return { box: assemble([at(sub, 0, down), at(sup, 0, -up), at(base, width)]), left, right };
}

// ---- limits ----

// Something in the middle above and below something else.
function stacked(base: Box, above: Box | undefined, below: Box | undefined, setting: Setting, lean = 0): Box {
  const width = Math.max(base.width, above?.width ?? 0, below?.width ?? 0), middle = (box: Box): number => (width - box.width) / 2;
  const parts: Part[] = [];
  if (above) {
    const rise = Math.max(constant(setting, 'upperLimitBaselineRiseMin'), constant(setting, 'upperLimitGapMin') + above.descent);
    parts.push(at(above, middle(above) + lean / 2, -base.ascent - rise));
  }
  parts.push(at(base, middle(base)));
  if (below) {
    const drop = Math.max(constant(setting, 'lowerLimitBaselineDropMin'), constant(setting, 'lowerLimitGapMin') + below.ascent);
    parts.push(at(below, middle(below) - lean / 2, base.descent + drop));
  }
  return assemble(parts, { width });
}

export function layLimit(limit: Limit, setting: Setting, path: RowPath): Built {
  const { atoms, box: base } = openPart(limit.base, setting, [...path, 0]), below = limit.position === 'below';
  const other = part(limit, 1, below ? cramped(inScript(setting)) : inScript(setting), path);
  const { left = 'ordinary', right = 'ordinary' } = edgeClasses(atoms);
  return { box: below ? stacked(base, undefined, other, setting) : stacked(base, other, undefined, setting), left, right };
}

export function layNary(nary: Nary, setting: Setting, path: RowPath): Built {
  const { env: { face, settings }, display, level } = setting, { operator = '∫' } = nary, { look, setting: own } = controlLook(nary, setting), size = sizeOf(own);
  const { atoms, box: base } = openPart(nary.base, setting, [...path, 2]);
  const integral = isIntegral(operator), limits = nary.limits ?? (integral ? settings.integralLimits : settings.otherLimits);
  const sub = isHiddenPart(nary, 0) ? undefined : part(nary, 0, cramped(inScript(setting)), path);
  const sup = isHiddenPart(nary, 1) ? undefined : part(nary, 1, inScript(setting), path);

  const wanted = nary.grow && nary.base.length ? base.ascent + base.descent : 0, usual = display ? largeOperator(face, operator, size, look) : letterBox(face, [operator], size, level, look).box;
  const drawn = usual.ascent + usual.descent >= wanted ? usual : growUp(face, operator, size, wanted, look);
  const lean = drawn.correction ?? 0, y = operator ? onAxis(drawn, setting) : 0;
  const sign: Box = assemble([at(drawn, 0, y)], { width: drawn.width });

  const parts: Part[] = [], room = (3 / 18) * sizeOf(setting);
  let x: number;
  if (limits === 'stacked' && display) {
    const whole = stacked(sign, sup, sub, setting, lean);
    parts.push(at(whole));
    x = whole.width + room;
  } else {
    const { up, down } = shifts(sign, !integral && !display && !nary.grow, sup, sub, setting), start = Math.max(0, sign.width - lean);
    parts.push(at(sign));
    if (sub) parts.push(at(sub, start, down));
    if (sup) parts.push(at(sup, sign.width, -up));
    x = Math.max(sign.width, sub ? start + sub.width : 0, sup ? sign.width + sup.width : 0) + (display && (sub || sup) ? constant(setting, 'spaceAfterScript') : room);
  }
  const { right = nary.base.length ? 'ordinary' : 'operator' } = edgeClasses(atoms);
  if (nary.base.length || setting.env.placeholders) parts.push(at(base, x));
  else parts.push(at({ ...EMPTY, ...(base.row && { row: base.row }) }, x - room));
  return { box: assemble(parts), left: 'operator', right };
}

// ---- braces and arrows ----

const ARROW_ROOM = 0.3;                    // so much longer than its text, in ems

export function layGroup(group: GroupCharacter, setting: Setting, path: RowPath): Built {
  const { mark = '⏟', position = 'bottom' } = group, { look } = controlLook(group, setting), { face } = setting.env, size = sizeOf(setting);
  const { align = 'top' } = group, top = position === 'top';
  const arrow = isRelation(mark), base = part(group, 0, arrow ? inScript(setting) : setting, path);
  if (!mark) return { box: base, left: 'ordinary', right: 'ordinary' };
  const sign = growAcross(face, mark, size, base.width + (arrow ? ARROW_ROOM * size : 0), look);
  const width = Math.max(sign.width, base.width), gap = constant(setting, top ? 'stretchStackGapAboveMin' : 'stretchStackGapBelowMin');

  // How far the baseline of the sign is below that of the text.
  const y = arrow ? (top ? -1 : 1) * (top ? base.ascent + gap + sign.descent : Math.max(gap + base.descent, constant(setting, 'upperLimitBaselineRiseMin') / 2) + sign.ascent)
    : top ? -Math.max(base.ascent, constant(setting, 'accentBaseHeight')) - gap - sign.descent : Math.max(base.descent, 0.1 * size) + gap + sign.ascent;
  const raised = align === position ? -y : 0; // the sign is on the line, not the text
  const box = assemble([at(base, (width - base.width) / 2, raised), at(sign, (width - sign.width) / 2, y + raised)], { width });
  return { box, left: arrow ? 'relation' : 'ordinary', right: arrow ? 'relation' : 'ordinary', ...(arrow && { wrap: 'operator' }) };
}
