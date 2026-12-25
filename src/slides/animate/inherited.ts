// The animations of a slide with those of its layout and master, which play before its own, as PowerPoint has it: one
// timing, as if the slide itself had them all. Their own shapes have names of their own in it, 'layout/5'. What they do to
// placeholders happens to those of the slide that stand in them, to every paragraph what the pattern does to its level.
import type { Drawing } from '../../core/drawing/model.ts';
import { isParagraph, textLength } from '../../core/text/text.ts';
import type { Presentation, Slide, TimeCondition, TimeNode, TimeTarget, Timing } from '../model.ts';
import { ancestorsOf, behind, isEmptyPlaceholder, sheetOf, type Sheet } from '../resolve/index.ts';
import { remember } from '../resolve/remember.ts';

type Below = 'master' | 'layout';
export const nameOn = (of: Below | 'slide', shape: string): string => (of === 'slide' ? shape : `${of}/${shape}`);

// The drawing that an animation speaks of.
export const drawingNamed = ({ slide, layout, master }: Sheet, name: string | undefined): Drawing | undefined =>
  slide?.shapes.find(({ id }) => id === name) ?? layout?.shapes.find(({ id }) => nameOn('layout', id) === name) ?? master?.shapes.find(({ id }) => nameOn('master', id) === name);

export const timingOf = remember((slide: Slide, presentation: Presentation): Timing | undefined => {
  const sheet = sheetOf(presentation, slide), { layout, master } = sheet, shown = new Set(behind(sheet).map(({ of }) => of));
  const standsIn = { layout: slide.showMasterAnimations !== false, master: slide.showMasterAnimations !== false && layout?.showMasterAnimations !== false };
  const below = Object.entries({ master, layout }).flatMap(([name, on]) => {
    const of = name as Below, namesOf = (id: string): readonly string[] => {
      const drawing = on!.shapes.find((shape) => shape.id === id);
      if (!drawing?.placeholder) return drawing && shown.has(of) ? [nameOn(of, id)] : [];
      return standsIn[of] ? slide.shapes.filter((shape) => !isEmptyPlaceholder(shape) && ancestorsOf(shape, sheet).includes(drawing)).map((shape) => shape.id) : [];
    };
    return on?.timing?.root?.children?.flatMap((node) => (isMain(node) ? [{ ...node, children: forSlide(beginnings(node), namesOf, slide) }] : aimed(node, aimBy(namesOf)))) ?? [];
  }).filter(({ children }) => children?.length);
  if (!below.length) return slide.timing;
  const all = [...below, ...slide.timing?.root?.children ?? []], main = all.filter(isMain);
  return { root: { type: 'parallel', children: [{ type: 'sequence', nodeType: 'mainSeq', children: main.flatMap(beginnings) }, ...all.filter((node) => !isMain(node))] } };
});

const isMain = ({ type, nodeType }: TimeNode): boolean => type === 'sequence' && nodeType !== 'interactiveSeq';
// What plays in a sequence. What begins with it says so by its name, which it is about to lose.
const beginnings = ({ id, children = [] }: TimeNode): readonly TimeNode[] =>
  children.map((child) => (id !== undefined && child.start?.some(({ node }) => node === id) ? { ...child, start: [{ delay: 0 }] } : child));

// ---- other targets ----

type Aim = (target: TimeTarget) => readonly TimeTarget[];
const aimBy = (namesOf: (shape: string) => readonly string[]): Aim => (target) => (target.shape === undefined ? [target] : namesOf(target.shape).map((shape) => ({ ...target, shape })));

// A node for other targets: one for each of them, and none where there is none.
function aimed(node: TimeNode, aim: Aim): TimeNode[] {
  const { children, followers, start, target } = node, inner = children?.flatMap((child) => aimed(child, aim));
  const begins = start?.flatMap((condition): TimeCondition[] => (condition.target ? aim(condition.target).map((one) => ({ ...condition, target: one })) : [condition]));
  if ((children?.length && !inner!.length) || (start?.length && !begins!.length)) return [];
  const rest = { ...node, ...(begins && { start: begins }), ...(inner && { children: inner }), ...(followers && { followers: followers.flatMap((follower) => aimed(follower, aim)) }) };
  return target ? aim(target).map((one) => ({ ...rest, target: one })) : [rest];
}

// The steps of a main sequence. Those that take a pattern's text by its paragraphs, of which each is one level of the outline,
// come again for as many paragraphs as the slide has: together with those below them that the pattern has together with them.
function forSlide(steps: readonly TimeNode[], namesOf: (shape: string) => readonly string[], slide: Slide): TimeNode[] {
  const result: TimeNode[] = [];
  for (let i = 0; i < steps.length; i++) {
    const shape = textOnly(steps[i]!), run = [steps[i]!];
    if (shape === undefined) { result.push(...aimed(steps[i]!, aimBy(namesOf))); continue; }
    while (i + 1 < steps.length && textOnly(steps[i + 1]!) === shape) run.push(steps[++i]!);
    for (const name of namesOf(shape)) result.push(...byParagraph(run, name, slide));
  }
  return result;
}

const targetsIn = (node: TimeNode): TimeTarget[] => [...(node.target ? [node.target] : []), ...(node.children ?? []).flatMap(targetsIn)];
// The one shape whose paragraphs a step is about.
function textOnly(step: TimeNode): string | undefined {
  const targets = targetsIn(step), [first] = targets;
  return targets.some(({ paragraphs }) => paragraphs) && targets.every(({ shape }) => shape === first!.shape) ? first!.shape : undefined;
}

function byParagraph(steps: readonly TimeNode[], name: string, slide: Slide): TimeNode[] {
  const shape = slide.shapes.find(({ id }) => id === name), blocks = shape?.type === 'shape' ? shape.text?.blocks ?? [] : [];
  const levels = blocks.map((block) => (isParagraph(block) && textLength({ blocks: [block] }) > 0 ? block.props.level ?? 0 : -1));
  const patterns = steps.map((step) => { const own = targetsIn(step).flatMap(({ paragraphs }) => (paragraphs ? [paragraphs] : [])); return { step, from: Math.min(...own.map(([from]) => from)), to: Math.max(...own.map(([, to]) => to)) }; });
  const turns: { readonly pattern: (typeof patterns)[number]; readonly paragraphs: number[] }[] = [];
  for (const [index, level] of levels.entries()) {
    const pattern = patterns.find(({ from, to }) => level >= from && level <= to), last = turns.at(-1);
    if (!pattern) continue;
    if (last?.pattern === pattern && level > pattern.from) last.paragraphs.push(index);
    else turns.push({ pattern, paragraphs: [index] });
  }
  return turns.flatMap(({ pattern, paragraphs }, i) => aimed(pattern.step, (target) => {
    if (!target.paragraphs) return turns.findIndex((turn) => turn.pattern === pattern) === i ? [{ ...target, shape: name }] : []; // the shape itself
    const [from, to] = target.paragraphs;
    return paragraphs.filter((index) => levels[index]! >= from && levels[index]! <= to).map((index) => ({ ...target, shape: name, paragraphs: [index, index] }));
  }));
}
