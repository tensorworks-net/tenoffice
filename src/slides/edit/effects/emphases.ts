// Emphasis: what changes about something while it is there; and what is done with videos and sounds.
import type { TimeNode, TimeValue } from '../../model.ts';
import type { Effect, Way } from '../effect.ts';
import { animate, discrete, inWays, lasting, mask, scale, set } from './parts.ts';

const HOLD = { fill: 'hold' } as const, BACK = { autoReverse: true, fill: 'remove' } as const;
const ACCENT: Effect['takes'] = { kind: 'color', value: { color: { theme: 'accent2' } } };
const FILL = ['fillcolor'], ALL = ['style.color', 'fillcolor', 'stroke.color'];

const color = (attribute: string, change: Partial<TimeNode>, more: Partial<TimeNode> = HOLD): TimeNode => ({ type: 'color', colorSpace: 'rgb', attribute: [attribute], ...change, ...more });
const filled = (more: Partial<TimeNode> = HOLD): TimeNode[] => [set('fill.type', 'solid', more), set('fill.on', 'true', more)];
const to = (attributes: readonly string[], value: TimeValue, more?: Partial<TimeNode>): TimeNode[] => [...attributes.map((one) => color(one, { to: value }, more)), ...(attributes.includes('fillcolor') ? filled(more) : [])];
// Another hue, more or less of it, lighter or darker: in degrees and shares.
const by = (hue: number, saturation: number, lightness: number): TimeNode[] => [...ALL.map((one) => color(one, { colorSpace: 'hsl', by: { channels: [hue, saturation, lightness] } })), ...filled().slice(0, 1)];

// At once, little by little, or through all the colors between, one way round or the other.
const throughColors = (attribute: string, ...also: readonly TimeNode[]): Readonly<Record<string, Way>> => ({
  gradual: { subtype: 2 }, instant: { subtype: 1, parts: [{ ...set(attribute, '{value}', HOLD), duration: 'indefinite' }, ...also.map((part) => ({ ...part, duration: 'indefinite' as const }))] },
  clockwise: { subtype: 6, parts: [color(attribute, { to: '{value}', colorSpace: 'hsl', direction: 'clockwise' }), ...also] },
  counterclockwise: { subtype: 10, parts: [color(attribute, { to: '{value}', colorSpace: 'hsl', direction: 'counterclockwise' }), ...also] },
});
const forEver = (...parts: readonly TimeNode[]): TimeNode[] => parts.map((part) => ({ ...part, duration: 'indefinite' as const }));

const emphasis = (id: number, name: string, duration: number, parts: readonly TimeNode[], { ways, ...more }: Pick<Effect, 'ways' | 'takes' | 'pieces'> = {}): Effect =>
  ({ class: 'emphasis', id, name, duration, parts: lasting(duration, parts), ...inWays(duration, ways), ...more });
const letters = (share: number): Effect['pieces'] => ({ by: 'letter', delay: { share } });

// There in a third of the time, and back again.
const SOON = { duration: 0.25, accelerate: 0.5, autoReverse: true, timeFilter: '0, 0; .33333, 1; 1, 1' };
const BOLD = set('style.fontWeight', 'bold'), ITALIC = set('style.fontStyle', 'italic'), UNDERLINED = set('style.textDecorationUnderline', 'true');
// What is not wanted is said, too.
const fontStyle = (bold: boolean, italic: boolean, underlined: boolean): TimeNode[] =>
  forEver(set('style.fontStyle', italic ? 'italic' : 'normal'), set('style.fontWeight', bold ? 'bold' : 'normal'), set('style.textDecorationUnderline', underlined ? 'true' : 'false'));
const rocking = (angle: number): TimeNode[] => [angle, -2 * angle, 2 * angle, -2 * angle, angle].map((degrees, i) => ({ type: 'rotate', fill: 'hold', attribute: ['r'], by: degrees, duration: i ? 0.2 : 0.1, ...(i && { start: [{ delay: i / 5 }] }) }));

export const EMPHASES = {
  // Of shapes
  fillColor: emphasis(1, 'Fill Color', 2, to(FILL, '{value}'), { takes: ACCENT, ways: throughColors('fillcolor', ...filled()) }),
  lineColor: emphasis(7, 'Line Color', 2, [color('stroke.color', { to: '{value}' }), set('stroke.on', 'true', HOLD)], { takes: ACCENT, ways: throughColors('stroke.color', set('stroke.on', 'true', HOLD)) }),
  growShrink: emphasis(6, 'Grow/Shrink', 2, [{ type: 'scale', fill: 'hold', by: '{value}' }], { takes: { kind: 'scale', value: { x: 1.5, y: 1.5 } } }),
  spin: emphasis(8, 'Spin', 2, [{ type: 'rotate', fill: 'hold', attribute: ['r'], by: '{value}' }], { takes: { kind: 'angle', value: 360 } }),
  transparency: emphasis(9, 'Transparency', 0.5, forEver(set('style.opacity', '{value}'), { ...mask('image', { settings: 'opacity: {value}' }), transition: undefined }), { takes: { kind: 'opacity', value: 0.5 } }),
  complementaryColor: emphasis(21, 'Complementary Color', 0.5, by(120, 0, 0)),
  complementaryColor2: emphasis(22, 'Complementary Color 2', 0.5, by(-120, 0, 0)),
  contrastingColor: emphasis(23, 'Contrasting Color', 0.5, by(180, 0, 0)),
  darken: emphasis(24, 'Darken', 0.5, by(0, -0.12549, -0.25098)),
  desaturate: emphasis(25, 'Desaturate', 0.5, by(0, -0.70196, 0)),
  lighten: emphasis(30, 'Lighten', 0.5, by(0, 0.12549, 0.25098)),
  pulse: emphasis(26, 'Pulse', 0.5, [{ ...mask('fade', { timeFilter: '0, 0; .2, .5; .8, .5; 1, 0' }), transition: 'out' }, { type: 'scale', duration: 0.25, autoReverse: true, fill: 'hold', by: { x: 1.05, y: 1.05 } }]),
  colorPulse: emphasis(27, 'Color Pulse', 0.5, to(['style.color', 'fillcolor'], '{value}', { ...BACK, duration: 0.25 }), { takes: { kind: 'color', value: { color: { theme: 'bg1' } } } }),
  objectColor: emphasis(19, 'Object Color', 0.5, to(['style.color', 'fillcolor'], '{value}'), { takes: ACCENT }),
  growWithColor: emphasis(28, 'Grow With Color', 0.5, [...to(['style.color', 'fillcolor'], '{value}', { ...HOLD, duration: 0.25 }), { type: 'scale', fill: 'hold', by: { x: 1.5, y: 1.5 } }], { takes: ACCENT }),
  teeter: emphasis(32, 'Teeter', 1, rocking(2)),
  blink: emphasis(35, 'Blink', 1, [discrete('style.visibility', 'string', [{ at: 0, value: 'hidden' }, { at: 0.5, value: 'visible' }], HOLD)]),

  // Of texts
  fontColor: emphasis(3, 'Font Color', 2, to(['style.color'], '{value}'), { takes: ACCENT, ways: throughColors('style.color') }),
  brushColor: emphasis(16, 'Brush Color', 0.5, [set('style.color', '{value}', HOLD), set('fillcolor', '{value}', HOLD), set('fill.type', 'solid', HOLD)], { takes: ACCENT, pieces: letters(0.04) }),
  colorWave: emphasis(20, 'Color Wave', 0.5, to(['style.color'], '{value}', { ...BACK, duration: 0.25 }), { takes: ACCENT, pieces: letters(0.1) }),
  underline: emphasis(18, 'Underline', 0.5, [{ ...UNDERLINED, ...HOLD }], { pieces: letters(0.04) }),
  boldFlash: emphasis(10, 'Bold Flash', 1, [discrete('style.fontWeight', 'string', [{ at: 0, value: 'normal' }, { at: 0.5, value: 'bold' }, { at: 0.6, value: 'normal' }, { at: 1, value: 'normal' }], HOLD)]),
  boldReveal: emphasis(15, 'Bold Reveal', 0.5, forEver(BOLD), { pieces: letters(0.04) }),
  font: emphasis(2, 'Font', 0.5, forEver(set('style.fontFamily', '{value}')), { takes: { kind: 'font', value: 'Arial' } }),
  fontSize: emphasis(4, 'Font Size', 2, [{ ...animate('style.fontSize', '', ''), keyframes: undefined, to: '{value}' }], { takes: { kind: 'size', value: 1.5 }, ways: { gradual: { subtype: 2 }, instant: { subtype: 1, parts: forEver(set('style.fontSize', '{value}')) } } }),
  fontStyle: emphasis(5, 'Font Style', 0.5, fontStyle(true, false, false), {
    // The numbers add up: 1 for bold, 2 for italic, 4 for underlined.
    ways: Object.fromEntries(['bold', 'italic', 'boldItalic', 'underlined', 'boldUnderlined', 'italicUnderlined', 'all']
      .map((name, i) => { const subtype = i + 1; return [name, { subtype, parts: fontStyle((subtype & 1) > 0, (subtype & 2) > 0, (subtype & 4) > 0) }]; })),
  }),
  styleEmphasis: emphasis(31, 'Style Emphasis', 0.5, [...to(['style.color'], '{value}'), ...forEver(BOLD, ITALIC)], { takes: ACCENT, pieces: letters(0.04) }),
  blast: emphasis(14, 'Blast', 1, [...to(['style.color'], '{value}', { ...BACK, duration: 0.5 }), scale(1, 2.5, { duration: 0.5, autoReverse: true })], { takes: ACCENT }),
  verticalHighlight: emphasis(33, 'Vertical Highlight', 0.5, [...['style.color', 'fillcolor'].map((one) => color(one, { to: '{value}' }, SOON)), set('fill.type', 'solid'), set('fill.on', 'true'), scale(1, [1, 1.4], SOON)], { takes: ACCENT, pieces: letters(0.1) }),
  shimmer: emphasis(36, 'Shimmer', 0.5, [scale(1, [0.8, 1], { duration: 0.25, autoReverse: true }), { type: 'rotate', attribute: ['r'], by: 5, duration: 0.25, autoReverse: true }, ...to(['style.color'], '{value}', { ...BACK, duration: 0.25 })], { takes: ACCENT, pieces: letters(0.1) }),
  wave: emphasis(34, 'Wave', 0.5, [
    { type: 'motion', path: 'M 0 0 L 0 -0.07213', origin: 'layout', attribute: ['ppt_x', 'ppt_y'], duration: 0.25, accelerate: 0.5, decelerate: 0.5, autoReverse: true, fill: 'hold' },
    ...rocking(2).slice(0, 4).map((part, i): TimeNode => ({ ...part, by: i % 3 ? -25 : 25, duration: 0.125, start: [{ delay: i / 8 }] })),
  ], { pieces: letters(0.1) }),
} satisfies Record<string, Effect>;

const media = (id: number, name: string, text: string): Effect => ({ class: 'media', id, name, duration: 0.001, parts: [{ type: 'command', command: { type: 'call', text }, duration: 0.001, fill: 'hold' }] });
export const MEDIA = { play: media(1, 'Play', 'playFrom(0.0)'), pause: media(2, 'Pause', 'togglePause'), stop: media(3, 'Stop', 'stop') } satisfies Record<string, Effect>;
