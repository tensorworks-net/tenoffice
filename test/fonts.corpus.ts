// Compares our reading of fonts with HarfBuzz and FreeType, by way of their Python bindings on the lab server, for all
// of the lab's fonts: glyphs, advances and places for words of many scripts, and the outlines of glyphs.
//
//   ./dev node test/fonts.corpus.ts [part of a file's name] [script]
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type FontFile, readFonts } from '../src/core/fonts/files/index.ts';

const LAB = join(homedir(), 'tenoffice');
const TEXTS: Readonly<Record<string, readonly string[]>> = {
  latin: ['AVATAR', 'Wolves', 'To.', 'office', 'ffl fi ti tt', 'Ärger', 'e\u0301a\u0308o\u0302\u0323', 'Hello, World!', 'fjord',
    '1/2 0123', 'a\u00adb', 'x\u00a0y', 'L’été', 'Tänk'],
  greek: ['Ελληνικά', 'άέή', 'ΑΥΤΟΣ'], cyrillic: ['Привет', 'ГУТА', 'й', 'љубав'],
  hebrew: ['שלום', 'בְּרֵאשִׁית', '(אב)'],
  arabic: ['السلام', 'لا', 'محمد', 'مُحَمَّد', 'الله', 'پاکستان', 'بِسْمِ', '(سلام)', 'كتاب١٢٣'],
  thai: ['ภาษาไทย', 'น้ำ', 'ที่', 'กำลัง'], lao: ['ພາສາລາວ', 'ນ້ຳ'],
  cjk: ['日本語', '「中文」、', '한국어', 'カタカナー'],
  devanagari: ['हिन्दी', 'क्षत्रिय', 'र्क', 'कि', 'प्रधान', 'श्री', 'द्ध', 'ज्ञान', 'कर्त्ता', 'ड़', 'ट्र'],
  bengali: ['বাংলা', 'ক্ষ', 'র্ক', 'কি', 'কো', 'স্ত্র', 'প্র'], gujarati: ['ગુજરાતી', 'ક્ષ', 'ર્ક', 'કિ'],
  gurmukhi: ['ਪੰਜਾਬੀ', 'ਕਿ', 'ਪ੍ਰ'],
  oriya: ['ଓଡ଼ିଆ', 'କି', 'କ୍ଷ', 'କୋ'], tamil: ['தமிழ்', 'கொ', 'க்ஷ', 'கௌ', 'ஸ்ரீ'], telugu: ['తెలుగు', 'క్ష', 'స్త్రీ', 'కి'],
  kannada: ['ಕನ್ನಡ', 'ಕ್ಷ', 'ರ್ಕ', 'ಕೊ', 'ಸ್ತ್ರೀ'],
  malayalam: ['മലയാളം', 'ക്ഷ', 'കൊ', 'സ്ത്രീ', 'പ്ര'], sinhala: ['සිංහල', 'ක්‍ෂ', 'කො', 'ශ්‍රී'],
  khmer: ['ខ្មែរ', 'ភាសា', 'កោ', 'ស្រី'], myanmar: ['မြန်မာ', 'ကြေး', 'ဘာသာ'],
  symbols: ['●▪✔→', '😀👍🏽'],
};
const RTL = new Set(['hebrew', 'arabic']);

const PYTHON = `
import sys, json, uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import ControlBoundsPen
from fontTools.pens.areaPen import AreaPen
import logging; logging.disable(logging.WARNING)
out = []
for job in json.load(sys.stdin):
    face = hb.Face(hb.Blob.from_file_path(job["file"]), job["index"]); font = hb.Font(face); results = []
    for text, rtl in job["texts"]:
        buffer = hb.Buffer(); buffer.add_str(text); buffer.guess_segment_properties(); buffer.direction = "rtl" if rtl else "ltr"
        hb.shape(font, buffer)
        results.append([[i.codepoint, p.x_advance, p.x_offset, p.y_offset] for i, p in zip(buffer.glyph_infos, buffer.glyph_positions)])
    outlines = []
    tt = TTFont(job["file"], fontNumber=job["index"], lazy=True)
    if "glyf" in tt or "CFF " in tt:                                 # not so in fonts of pictures
        glyphs = tt.getGlyphSet(); names = tt.getGlyphOrder()
        for g in job["outlines"]:
            pen = ControlBoundsPen(glyphs, ignoreSinglePoints=True); area = AreaPen(glyphs); glyphs[names[g]].draw(pen); glyphs[names[g]].draw(area)
            outlines.append([list(pen.bounds) if pen.bounds else None, area.value])
    out.append({"results": results, "outlines": outlines})
json.dump(out, sys.stdout)
`;

const [only = '', script] = process.argv.slice(2);
const root = join(LAB, 'fonts');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(ttf|otf|ttc)$/.test(name)
  && name.includes(only)).sort();
type Shaped = [glyph: number, advance: number, x: number, y: number][];

const jobs: { file: string; index: number; font: FontFile; texts: [string, boolean, string][]; outlines: number[] }[] = [];
for (const name of files) {
  const file = join(root, name);
  for (const [index, font] of readFonts(readFileSync(file)).entries()) {
    const texts = Object.entries(TEXTS).filter(([key]) => !script || key === script)
      .flatMap(([key, list]) => list.filter((text) =>
        [...text].every((char) => font.glyph(char.codePointAt(0)!) || char === '\u00ad' || char === '\u200d')).map((text): [string,
        boolean, string] => [text, RTL.has(key), key]));
    jobs.push({ file, index, font, texts, outlines: Array.from({ length: 24 }, (_, i) => Math.floor((i * font.glyphCount) / 24)) });
  }
}
const input = JSON.stringify(jobs.map(({ file, index, texts, outlines }) =>
  ({ file, index, texts: texts.map(([text, rtl]) => [text, rtl]), outlines })));
const expected = JSON.parse(execFileSync(join(LAB, 'venv/bin/python'), ['-I', '-c', PYTHON],
  { input, maxBuffer: 1 << 30, encoding: 'utf8' })) as { results: Shaped[]; outlines: [number[] | null, number][] }[];

const tally = new Map<string, { good: number; glyphs: number; width: number; count: number; examples: string[] }>();
let outlinesGood = 0, outlineCount = 0;
const badOutlines: string[] = [];
for (const [j, { file, index, font, texts, outlines }] of jobs.entries()) {
  for (const [t, [text, rtl, key]] of texts.entries()) {
    const theirs = expected[j]!.results[t]!.filter(([glyph, advance]) => advance || glyph !== font.glyph(0x20)
      || text.includes(' '));
    const ours = font.shape(text, { rtl }).map(({ glyph, advance, x, y }): Shaped[number] => [glyph, advance, x, y]);
    const entry = tally.get(key) ?? { good: 0, glyphs: 0, width: 0, count: 0, examples: [] };
    tally.set(key, entry);
    entry.count++;
    const width = (list: Shaped) => list.reduce((sum, [, advance]) => sum + advance, 0);
    const sameGlyphs = ours.map(([glyph]) => glyph).join() === theirs.map(([glyph]) => glyph).join(),
      sameWidth = Math.abs(width(ours) - width(theirs)) < 1.5;
    const close = sameGlyphs && ours.every((glyph, i) => glyph.every((value, k) => Math.abs(value - theirs[i]![k]!) < 1.5));
    if (close) entry.good++;
    if (sameGlyphs) entry.glyphs++;
    if (sameWidth) entry.width++;
    if (!close) entry.examples.push(`${file.split('/').at(-1)}#${index} ${JSON.stringify(text)}\n      ours   ${ours.join(' ')}\n      theirs ${theirs.join(' ')}`);
  }
  for (const [k, glyph] of outlines.entries()) {
    const known = expected[j]!.outlines[k];
    if (!known) break;
    const [bounds, area] = known, path = font.outline(glyph);
    const xs = path.flatMap((command) => command.slice(1).filter((_, i) => i % 2 === 0) as number[]),
      ys = path.flatMap((command) => command.slice(1).filter((_, i) => i % 2 === 1) as number[]);
    const ours = xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null;
    outlineCount++;
    if (ours === null ? !bounds || !area : bounds?.every((value, i) => Math.abs(value - ours[i]!) < 1.5)) outlinesGood++;
    else badOutlines.push(`${file.split('/').at(-1)}#${index} glyph ${glyph}: ${ours}, not ${bounds}`);
  }
}
for (const [key, { good, glyphs, width, count, examples }] of tally) {
  console.log(`${key.padEnd(11)} ${count} texts: ${good} the same, ${glyphs} with the same glyphs, ${width} of the same width`);
  for (const example of examples.slice(0, script ? 12 : 2)) console.log(`    ${example}`);
}
console.log(`outlines: ${outlinesGood} of ${outlineCount} have the same bounds`);
for (const bad of badOutlines.slice(0, 10)) console.log(`    ${bad}`);
