import { readFileSync } from 'node:fs';
import { readSlides } from '../../tools/drawing/slides.ts';
import { paintDrawing } from '../../src/core/drawing/paint/drawing.ts';
const s = await readSlides(readFileSync(process.argv[2]!));
const d = s[0]!.drawings[Number(process.argv[3] ?? 1)]!;
console.log(JSON.stringify(d).slice(0, 1500));
console.log(JSON.stringify(paintDrawing(d, s[0]!.environment), (k, v) => (k === 'source' ? undefined : v)).slice(0, 3000));
