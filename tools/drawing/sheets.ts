// Compares our drawings with LibreOffice's: makes the sheets of sheets.py, has both render them, and puts the two side by
// side, ours on the left.  ./dev node tools/drawing/sheets.ts [sheet…]   → ~/tenoffice/tmp/drawing/sheets/<sheet>-<page>.png
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { loadPresets } from '../../src/core/drawing/geometry/presets.ts';
import { PRESET_SHAPES } from '../../src/core/drawing/geometry/preset-shapes.ts';
import { PRESET_WARPS } from '../../src/core/drawing/geometry/preset-warps.ts';
import { resolveHandles } from '../../src/core/drawing/geometry/shape.ts';
import { likeness } from '../compare/pictures.ts';
import { canvas } from '../environment.ts';
import { paintSlide, readSlides } from './slides.ts';

const lab = join(homedir(), 'tenoffice'), out = join(lab, 'tmp/drawing/sheets');
mkdirSync(out, { recursive: true });
const presets = await loadPresets();
// How far each shape's handles can be dragged.
const limits = (preset: string) => Object.fromEntries(resolveHandles({ preset }, 60, 45, presets).flatMap(({ handle }) => (handle.type === 'xy' ? [handle.horizontal, handle.vertical] : [handle.radius, handle.angle])
  .flatMap((range) => (range ? [[range.adjust, { low: Math.round(Number(range.min ?? 0)), high: Math.round(Number(range.max ?? 0)) }] as const] : []))));
writeFileSync(join(out, 'names.json'), JSON.stringify({ shapes: Object.fromEntries(Object.keys(PRESET_SHAPES).map((name) => [name, limits(name)])), warps: Object.keys(PRESET_WARPS) }));
execFileSync(join(lab, 'venv/bin/python'), [join(import.meta.dirname, 'sheets.py'), join(out, 'names.json'), out], { stdio: 'inherit' });

const wanted = process.argv.slice(2), SCALE = 1.5;
const sheets = readdirSync(out).filter((name) => name.endsWith('.pptx')).map((name) => name.slice(0, -5)).filter((name) => !wanted.length || wanted.includes(name));
if (sheets.length) {
  execFileSync('soffice', [`-env:UserInstallation=file://${lab}/tmp/drawing/lo`, '--headless', '--convert-to', 'pdf', '--outdir', out, ...sheets.map((name) => join(out, `${name}.pptx`))], {
    stdio: 'ignore', env: { ...process.env, FONTCONFIG_FILE: join(lab, 'fonts.conf') }, timeout: 300_000,
  });
}
for (const sheet of sheets) {
  const slides = await readSlides(readFileSync(join(out, `${sheet}.pptx`)));
  execFileSync('mutool', ['draw', '-q', '-r', String(72 * SCALE), '-o', join(out, `${sheet}-lo-%d.png`), join(out, `${sheet}.pdf`)]);
  for (const [i, slide] of slides.entries()) {
    const width = slide.width * SCALE, height = slide.height * SCALE;
    const { canvas: ours, context } = canvas(width, height);
    context.scale(SCALE, SCALE);
    paintSlide(context, slide);
    const theirs = await loadImage(join(out, `${sheet}-lo-${i + 1}.png`));
    const { canvas: both, context: side } = canvas(width * 2, height);
    side.drawImage(ours as never, 0, 0);
    side.drawImage(theirs as never, width, 0, width, height);
    const file = join(out, `${sheet}-${i + 1}.png`);
    writeFileSync(file, both.toBuffer('image/png'));
    console.log(file, likeness(side.getImageData(0, 0, width, height), side.getImageData(width, 0, width, height)).toFixed(3));
  }
}
