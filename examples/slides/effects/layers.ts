// A thing that comes apart: slabs in PowerPoint's own 3-D, seen from a corner, that morph moves up and down. `node layers.ts`
// writes layers.pptx.
import { writeFile } from 'node:fs/promises';
import { createPresentation, font, line, paragraph, run, shape, textBox, write, type NewSlide } from '@tensorworks-net/tenoffice/slides';

const LAYERS = [                           // from the bottom
  { name: 'Database', says: 'One source of truth', color: '3557F0', side: '1C2F94' },
  { name: 'Services', says: 'Each does one thing', color: '6A3DE8', side: '4322A8' },
  { name: 'Interface', says: 'The same for every client', color: 'D6409F', side: '96246B' },
  { name: 'App', says: 'All that people ever see', color: 'FF8A4C', side: 'C2551C' },
];
const WIDTH = 230, DEEP = 230, THICK = 14, WHITE = { rgb: 'FFFFFF' }, HEAVY = font('Montserrat Black'), PLAIN = font('Montserrat');
const inDepth = (side: string): string => '<a:scene3d><a:camera prst="isometricTopUp"/><a:lightRig rig="threePt" dir="t"/></a:scene3d>'
  + `<a:sp3d extrusionH="${THICK * 12700}" prstMaterial="matte"><a:bevelT w="25400" h="12700"/><a:extrusionClr><a:srgbClr val="${side}"/></a:extrusionClr></a:sp3d>`;

const slide = (gap: number, chosen: number | undefined, title: string, props: Pick<NewSlide, 'transition'>): NewSlide => ({
  layout: 'Blank', background: { type: 'gradient', angle: 60, stops: [{ at: 0, color: { rgb: '14102B' } }, { at: 1, color: { rgb: '2A1748' } }] },
  content: [
    textBox({ x: 48, y: 40, width: 420, height: 130 }, paragraph(run(title, { font: HEAVY, size: 40, color: WHITE })), { name: '!!title' }),
    ...LAYERS.flatMap(({ name, says, color, side }, i) => {
      const middle = 292 - (i - 1.5) * gap, x = 690 + (chosen === i ? -120 : 0), isQuiet = chosen !== undefined && chosen !== i, dim = (hex: string): string => (isQuiet ? hex.replace(/../g, (part) => Math.round(parseInt(part, 16) * 0.4 + 12).toString(16).padStart(2, '0')).toUpperCase() : hex);
      return [
        shape('roundRect', { x: x - WIDTH / 2, y: middle - DEEP / 2, width: WIDTH, height: DEEP }, {
          name: `!!${name}`, geometry: { preset: 'roundRect', adjust: { adj: 12000 } }, fill: { type: 'solid', color: { rgb: dim(color) } }, line: { fill: { type: 'none' } }, scene3d: inDepth(dim(side)),
          text: paragraph(run(name, { font: HEAVY, size: 26, color: isQuiet ? { rgb: '8F88A8' } : WHITE })), body: { anchor: 'bottom', insetBottom: 14 },
        }),
        ...(chosen === i ? [
          line([276, middle], [x - 206, middle], { name: `!!line ${name}`, line: { width: 2, fill: { type: 'solid', color: { rgb: color } }, tail: { type: 'oval' } } }),
          textBox({ x: 48, y: middle - 34, width: 250, height: 60 }, [paragraph(run(name, { font: HEAVY, size: 22, color: { rgb: color } })), paragraph(run(says, { font: PLAIN, size: 14, color: WHITE }))], { name: `!!about ${name}` }),
        ] : []),
      ];
    }),
  ],
  ...props,
});

const morph = (duration: number, after: number): Pick<NewSlide, 'transition'> => ({ transition: { type: 'morph', duration, after } });
export const layers = createPresentation({
  slides: [
    slide(THICK, undefined, 'It looks simple.', { transition: { type: 'fade', duration: 0.6, after: 1 } }),
    slide(92, undefined, 'It is not.', morph(1.4, 0.7)),
    ...LAYERS.map((_, i) => slide(92, LAYERS.length - 1 - i, 'It is not.', morph(0.8, 0.8))),
    slide(THICK, undefined, 'But it feels like it.', morph(1.4, 1.6)),
  ],
  properties: { title: 'Layers' },
});

if (import.meta.main) await writeFile('layers.pptx', await write(layers));
