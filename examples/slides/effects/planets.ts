// Five slides and one transition: with morph, whatever has the same name on two slides flies from where it was to where it is.
// The planets turn as they come, their names pass by behind them, digits look for their place in the next number, the stars drift. `node planets.ts`
// writes planets.pptx.
import { writeFile } from 'node:fs/promises';
import { createPresentation, font, paragraph, picture, pictureFrom, run, shape, textBox, write, type Fill, type NewSlide } from '@tensorworks-net/tenoffice/slides';
import { sphere, stars, SURFACES } from './planets-art.ts';

const PLANETS = [
  { name: 'Venus', color: 'E8B25A', facts: ['12,104 km', '243 days', '108 million km'] },
  { name: 'Earth', color: '4C9BE8', facts: ['12,756 km', '23.9 hours', '150 million km'] },
  { name: 'Mars', color: 'E0653A', facts: ['6,792 km', '24.6 hours', '228 million km'] },
  { name: 'Jupiter', color: 'E3A877', facts: ['142,984 km', '9.9 hours', '778 million km'] },
  { name: 'Neptune', color: '4C6FF0', facts: ['49,528 km', '16.1 hours', '4,515 million km'] },
] as const;
const FACTS = ['Diameter', 'One turn', 'From the Sun'], WHITE = { rgb: 'FFFFFF' }, HEAVY = font('Montserrat Black'), PLAIN = font('Montserrat');
const pictures = PLANETS.map(({ name }) => pictureFrom(sphere(SURFACES[name], 900)));

// Where a planet is that is so many places from the one in the middle.
const placeOf = (away: number) => {
  const size = away === 0 ? 580 : Math.abs(away) === 1 ? 92 : 40, x = 480 + Math.sign(away) * [0, 415, 560, 640, 700][Math.abs(away)]!, y = away === 0 ? 505 : 200 - Math.abs(away) * 60;
  return { x: x - size / 2, y: y - size / 2, width: size, height: size };
};
const NIGHT: Fill = {                      // from the bright side to the dark one
  type: 'gradient', path: 'circle', focus: { left: 0.3, top: 0.16, right: 0.7, bottom: 0.84 },
  stops: [{ at: 0, color: { rgb: 'FFFFFF', changes: [['alpha', 0.22]] } }, { at: 0.22, color: { rgb: '000000', changes: [['alpha', 0]] } }, { at: 0.62, color: { rgb: '000004', changes: [['alpha', 0.72]] } }, { at: 1, color: { rgb: '000008', changes: [['alpha', 0.97]] } }],
};
const glow = (color: string): Fill => ({ type: 'gradient', path: 'circle', focus: { left: 0.5, top: 0.8, right: 0.5, bottom: 0.2 }, stops: [{ at: 0, color: { rgb: color, changes: [['lumMod', 0.45]] } }, { at: 1, color: { rgb: '05060F' } }] });

const slide = ({ name, color, facts }: (typeof PLANETS)[number], at: number): NewSlide => ({
  layout: 'Blank', name, background: glow(color),
  content: [
    ...[1, 2].map((depth) => shape(stars(depth, 90), { x: -40 - at * 45 * depth, y: 0, width: 1500, height: 540 }, { name: `!!stars ${depth}`, fill: { type: 'solid', color: { rgb: 'FFFFFF', changes: [['alpha', depth * 0.3]] } }, line: { fill: { type: 'none' } } })),
    ...PLANETS.map((planet, i) => textBox({ x: (i - at) * 1000, y: 40, width: 960, height: 160 }, paragraph(run(planet.name.toUpperCase(), { font: HEAVY, size: 128, color: WHITE, spacing: 4 }), { align: 'center' }), { name: `!!name of ${planet.name}` })),
    ...PLANETS.flatMap((planet, i) => [
      picture(pictures[i]!, { name: `!!${planet.name}`, description: planet.name, frame: { ...placeOf(i - at), rotation: (at - i) * 75 }, geometry: { preset: 'ellipse' }, effects: { glow: { radius: i === at ? 26 : 5, color: { rgb: planet.color, changes: [['alpha', 0.45]] } } } }),
      shape('ellipse', placeOf(i - at), { name: `!!night of ${planet.name}`, fill: NIGHT, line: { fill: { type: 'none' } } }),
    ]),
    ...FACTS.map((fact, i) => textBox({ x: 40, y: 236 + i * 70, width: 200, height: 60 }, [
      paragraph(run(fact, { font: PLAIN, size: 12, color: { rgb: color }, spacing: 1 })), paragraph(run(facts[i]!, { font: HEAVY, size: 18, color: WHITE })),
    ], { name: `!!fact ${i}` })),
  ],
  transition: at === 0 ? { type: 'fade', duration: 0.8, after: 1.4 } : { type: 'morph', options: { option: 'byChar' }, duration: 1.7, after: 1.3 },
});

export const planets = createPresentation({ slides: PLANETS.map(slide), properties: { title: 'Planets' } });

if (import.meta.main) await writeFile('planets.pptx', await write(planets));
