import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { index, root } from '../../tools/lab-fonts.ts';
const browser = await chromium.launch(), tab = await browser.newPage();
const all = index.families['Noto Sans Thai']!.faces.filter((f) => !f.index && f.stretch === 100).map(({ file, weight, style }) => ({ file, weight, style }));
console.log(JSON.stringify(all.map(({ file, weight, style }) => `${file} ${weight} ${style}`)));
const got = await tab.evaluate(async (faces) => {
  const out: string[] = [];
  const context = new OffscreenCanvas(1, 1).getContext('2d')!, text = 'ภาษาไทย';
  const say = (what: string) => out.push(`${what}: ${context.measureText(text).width.toFixed(1)}  [${context.font}]`);
  context.font = '1000px "Noto Sans Thai", sans-serif'; say('installed');
  context.font = '1000px sans-serif'; say('sans-serif');
  for (const { data, weight } of faces) { const face = new FontFace('Noto Sans Thai', Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { weight: String(weight) }); await face.load(); document.fonts.add(face); }
  context.font = '1000px "Noto Sans Thai", sans-serif'; say('loaded');
  context.fontKerning = 'normal'; say('kerning');
  context.fontVariantCaps = 'normal'; say('caps');
  context.letterSpacing = '0px'; say('spacing 0');
  context.textRendering = 'geometricPrecision'; say('geometric');
  context.letterSpacing = '0.0001px'; say('spacing');
  context.letterSpacing = '0px'; say('spacing back');
  context.font = 'bold 1000px "Noto Sans Thai", sans-serif'; say('bold');
  return out;
}, all.map(({ file, weight }) => ({ data: readFileSync(join(root, file)).toString('base64'), weight })));
console.log(got.join('\n'));
await browser.close();
