// Makes a smaller file of every font in the lab, with the glyphs of a few words, and has fontTools read it: the glyphs
// have to be there under their own numbers, with the same outlines and widths, and the others empty.
//
//   ./dev node test/subsets.corpus.ts [part of a file's name]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFonts } from '../src/core/fonts/files/index.ts';
import { index, root } from '../tools/lab-fonts.ts';

const PYTHON = `
import sys, json, io, logging; logging.disable(logging.WARNING)
from fontTools.ttLib import TTFont
from fontTools.cffLib import CFFFontSet
from fontTools.pens.recordingPen import RecordingPen, DecomposingRecordingPen
def drawn(glyphs, name, pen=None):
    pen = pen or RecordingPen(); glyphs[name].draw(pen); return pen.value
out = []
for job in json.load(sys.stdin):
    try:
        whole = TTFont(job["file"], fontNumber=job["index"], lazy=True); names = whole.getGlyphOrder(); bad = []
        data = open(job["part"], "rb").read()
        if job["kind"] == "cff":
            fonts = CFFFontSet(); fonts.decompile(io.BytesIO(data), None); top = fonts[0]; charset = top.charset; part = top.CharStrings; old = whole["CFF "].cff[0].CharStrings
            for g in job["glyphs"]:
                name = "cid%05d" % g if "cid%05d" % g in part else charset[g]
                if drawn(part, name) != drawn(old, names[g]): bad.append(g)
        else:
            part = TTFont(io.BytesIO(data)); order = part.getGlyphOrder(); glyf = part.getGlyphSet(); old = whole.getGlyphSet()
            for g in job["glyphs"]:
                if drawn(glyf, order[g], DecomposingRecordingPen(glyf)) != drawn(old, names[g], DecomposingRecordingPen(old)) or part["hmtx"][order[g]] != whole["hmtx"][names[g]]: bad.append(g)
            kept, todo = set(), [names[g] for g in job["glyphs"]]  # with what they are composed of
            while todo:
                name = todo.pop()
                if name not in kept: kept.add(name); todo += whole["glyf"][name].getComponentNames(whole["glyf"])
            for g in range(1, len(order)):
                if names[g] not in kept and part["glyf"][order[g]].numberOfContours: bad.append(-g)
        out.append(bad[:5])
    except Exception as error: out.append(type(error).__name__ + ": " + str(error)[:200])
json.dump(out, sys.stdout)
`;
const [only = ''] = process.argv.slice(2), directory = join(homedir(), 'tenoffice/tmp/text/subsets');
mkdirSync(directory, { recursive: true });
const faces = Object.values(index.families).flatMap(({ faces }) => faces).filter(({ file }) => file.includes(only));
const files = [...new Map(faces.map((face) => [`${face.file}#${face.index}`, face])).values()];
let good = 0, before = 0, after = 0, count = 0;
try {
  for (let from = 0; from < files.length; from += 20) {
    const jobs = files.slice(from, from + 20).flatMap(({ file, index: at }, i) => {
      const data = readFileSync(join(root, file)), font = readFonts(data)[at]!;
      const glyphs = [...new Set(['Hamburgefonstiv Äé 123', 'السلام', '日本語한국',
        'क्षत्रि'].flatMap((text) => font.shape(text).map(({ glyph }) => glyph)))].filter((glyph) => glyph > 0);
      if (!glyphs.length || (font.kind === 'truetype' && !font.table('glyf'))) return [];
      const subset = font.subset(glyphs), part = join(directory, String(i));
      writeFileSync(part, subset);
      before += data.length;
      after += subset.length;
      return [{ file: join(root, file), index: at, part, kind: font.kind, glyphs }];
    });
    const results = JSON.parse(execFileSync(join(homedir(), 'tenoffice/venv/bin/python'), ['-I', '-c', PYTHON],
      { input: JSON.stringify(jobs), encoding: 'utf8', maxBuffer: 1 << 28 })) as (number[] | string)[];
    for (const [i, result] of results.entries()) {
      count++;
      if (result.length === 0) good++;
      else console.log(`${jobs[i]!.file.slice(root.length)}#${jobs[i]!.index}: ${typeof result === 'string' ? result : `glyphs ${result.join()}`}`);
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log(`${good} of ${count} fonts have the same glyphs in a part of them; ${(before / count / 1024).toFixed(0)} KB become ${(after / count / 1024).toFixed(0)} KB on average`);
if (good < count) process.exitCode = 1;
