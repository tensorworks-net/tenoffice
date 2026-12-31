// Effects: the a:effectLst of a shape, a text or a theme. An a:effectDag, the general form that nothing but old files has,
// may combine effects in any way. Of each kind that is in it the first is read, and as long as nobody changes them it is
// written as it was.
import { BLACK, toHex } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import type { Effects, Reflection, Shadow } from '../model.ts';
import { expandedShadow, validPreset } from '../shadow.ts';
import { readKept } from '../../package/kept.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import type { Blend } from '../../paint/scene.ts';
import { readColor, writeColor } from './color.ts';
import { keepXml, restoreXml, type ReadContext, type WriteContext } from './context.ts';
import { leftover, withExtra } from './extra.ts';
import { readFill, writeFill } from './fill.ts';
import { angle, bool, defined, fraction, length, toAngle, toFraction, toLength } from './values.ts';

const BLENDS: Readonly<Record<string, Blend | undefined>> = { mult: 'multiply', screen: 'screen', darken: 'darken', lighten: 'lighten' }; // or 'over'

// The effects that are the parent's child, or undefined if it says nothing of them. An empty list means none.
export function readEffects(parent: XmlElement | undefined, context: ReadContext): Effects | undefined {
  const list = child(parent, 'a:effectLst');
  if (!list) {
    const graph = child(parent, 'a:effectDag');
    return graph && { ...readGraph(graph), extra: keepXml(graph, context) };
  }
  const over = child(list, 'a:fillOverlay'), second = over && readFill(over, context);
  return defined<Effects>({
    ...readAlone(list),
    overlay: second && defined({ fill: second, blend: entryOf(BLENDS, attribute(over, 'blend') ?? '') }),
    extra: leftover(list, context),
  });
}

// Those that need nothing but what is written there.
function readAlone(list: XmlElement): Effects {
  const outer = child(list, 'a:outerShdw') ?? child(list, 'a:prstShdw'), inner = child(list, 'a:innerShdw');
  const glow = child(list, 'a:glow'), soft = child(list, 'a:softEdge'), blur = child(list, 'a:blur'), reflection = child(list, 'a:reflection');
  return defined<Effects>({
    outerShadow: outer && readShadow(outer),
    innerShadow: inner && readShadow(inner),
    glow: glow && { radius: length(attribute(glow, 'rad')) ?? 0, color: readColor(glow) ?? { rgb: toHex(BLACK) } },
    softEdge: soft && { radius: length(attribute(soft, 'rad')) ?? 0 },
    blur: blur && defined({ radius: length(attribute(blur, 'rad')) ?? 0, grow: bool(attribute(blur, 'grow')) }),
    reflection: reflection && readReflection(reflection),
  });
}

function readGraph(graph: XmlElement): Effects {
  const parts = (element: XmlElement): XmlElement[] => [...elements(element)].flatMap((part) => (part.name === 'a:cont' ? parts(part) : [part]));
  return readAlone({ name: 'a:effectLst', attributes: {}, children: parts(graph) });
}

const readShadow = (element: XmlElement): Shadow => defined<Shadow>({
  color: readColor(element) ?? { rgb: toHex(BLACK) },
  preset: element.name === 'a:prstShdw' ? readPreset(attribute(element, 'prst')) : undefined,
  blur: length(attribute(element, 'blurRad')) ?? 0,
  distance: length(attribute(element, 'dist')) ?? 0,
  direction: angle(attribute(element, 'dir')) ?? 0,
  ...readPlacement(element),
});

function readPreset(name: string | undefined): number | undefined {
  const n = Number(name?.slice(4));
  return validPreset(n) && name === `shdw${n}` ? n : undefined;
}

const readPlacement = (element: XmlElement) => ({
  scaleX: fraction(attribute(element, 'sx')),
  scaleY: fraction(attribute(element, 'sy')),
  skewX: angle(attribute(element, 'kx')),
  skewY: angle(attribute(element, 'ky')),
  align: attribute(element, 'algn'),
  rotateWithShape: bool(attribute(element, 'rotWithShape')),
});

const readReflection = (element: XmlElement): Reflection => defined<Reflection>({
  blur: length(attribute(element, 'blurRad')) ?? 0,
  distance: length(attribute(element, 'dist')) ?? 0,
  direction: angle(attribute(element, 'dir')) ?? 0,
  startOpacity: fraction(attribute(element, 'stA')) ?? 1,
  startAt: fraction(attribute(element, 'stPos')) ?? 0,
  endOpacity: fraction(attribute(element, 'endA')) ?? 0,
  endAt: fraction(attribute(element, 'endPos')) ?? 1,
  fadeDirection: angle(attribute(element, 'fadeDir')) ?? 90,
  ...readPlacement(element),
});

export function writeEffects(effects: Effects, context: WriteContext): XmlElement {
  const graph = effects.extra?.startsWith('<a:effectDag') ? readKept(restoreXml(effects.extra, context))?.[0] : undefined, { extra: _, ...drawn } = effects;
  if (graph && equal(drawn, readGraph(graph))) return graph;
  const { blur, glow, innerShadow, outerShadow, overlay, reflection, softEdge } = effects;
  return withExtra(xml('a:effectLst', null,
    blur && xml('a:blur', { rad: toLength(blur.radius), grow: blur.grow }),
    overlay && xml('a:fillOverlay', { blend: Object.keys(BLENDS).find((name) => entryOf(BLENDS, name) === overlay.blend) ?? 'over' }, writeFill(overlay.fill, context)),
    glow && xml('a:glow', { rad: toLength(glow.radius) }, writeColor(glow.color)),
    innerShadow && xml('a:innerShdw', writeOffset(innerShadow), writeColor(innerShadow.color)),
    outerShadow && writeShadow(outerShadow),
    reflection && xml('a:reflection', {
      blurRad: toLength(reflection.blur) || undefined,
      stA: toFraction(reflection.startOpacity), stPos: toFraction(reflection.startAt) || undefined,
      endA: toFraction(reflection.endOpacity) || undefined, endPos: toFraction(reflection.endAt),
      dist: toLength(reflection.distance) || undefined, dir: toAngle(reflection.direction) || undefined,
      fadeDir: reflection.fadeDirection === 90 ? undefined : toAngle(reflection.fadeDirection),
      ...writePlacement(reflection),
    }),
    softEdge && xml('a:softEdge', { rad: toLength(softEdge.radius) })), effects.extra, context);
}

function writeShadow(shadow: Shadow): XmlElement {
  const { preset, color } = shadow, offset = writeOffset(shadow);
  if (validPreset(preset) && !offset.blurRad && Object.values(writePlacement(shadow)).every((value) => value === undefined)) {
    return xml('a:prstShdw', { prst: `shdw${preset}`, ...offset }, writeColor(color));
  }
  return xml('a:outerShdw', { ...offset, ...writePlacement(expandedShadow(shadow)) }, writeColor(color));
}

const writeOffset = ({ blur, distance, direction }: Shadow) => ({
  blurRad: toLength(blur) || undefined, dist: toLength(distance) || undefined, dir: toAngle(direction) || undefined,
});

// The tangent repeats every half turn. Old drawings may give the angle on the other
// side of the vertical, but a DrawingML skew must be strictly between -90° and 90°.
function skew(degrees: number | undefined): number | undefined {
  const angle = toAngle(degrees);
  if (angle === undefined) return undefined;
  const vertical = 5_400_000, turn = angle % (2 * vertical);
  const acute = turn > vertical ? turn - 2 * vertical : turn < -vertical ? turn + 2 * vertical : turn;
  return Math.max(1 - vertical, Math.min(vertical - 1, acute));
}

const writePlacement = (shadow: Pick<Shadow, 'scaleX' | 'scaleY' | 'skewX' | 'skewY' | 'align' | 'rotateWithShape'>) => ({
  sx: toFraction(shadow.scaleX), sy: toFraction(shadow.scaleY), kx: skew(shadow.skewX), ky: skew(shadow.skewY),
  algn: shadow.align, rotWithShape: shadow.rotateWithShape,
});
