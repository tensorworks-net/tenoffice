import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
import { open } from '../../src/word/doc/open.ts';
import { Characters, WORD_97 } from '../../src/word/doc/characters.ts';
import { WORD_95 } from '../../src/word/doc/word6.ts';
const wanted = process.argv[2] ?? '', counts: Record<string, number> = {};
for (const { path, format, password } of await corpus()) {
  if ((format !== 'doc' && format !== 'dot') || !path.includes(wanted)) continue;
  try {
    const file = readFileSync(join(LAB, 'corpus', path)), main = isCfb(file) ? readStream(readCfb(file), 'WordDocument') : undefined;
    if (!main || (main[0]! | (main[1]! << 8)) === 0xa5ec) continue;
    const { fib, streams } = open(file, password === undefined ? {} : { password });
    const characters = new Characters(streams, fib, fib.isWord97 ? WORD_97 : WORD_95, () => {});
    let start = 0, shown = 0;
    for (const found of characters.text.matchAll(/[\r\x07\f]/g)) {
      const at = found.index, prls = characters.paragraph(at).prls, anld = prls.find(({ code }) => code === 0xc63e), level = prls.find(({ code }) => code === 0x2460), list = prls.find(({ code }) => code === 0x460b);
      if (anld || level) {
        const key = `${fib.isWord97 ? '97' : '6'} ${anld ? `anld ${anld.value.length}` : 'no anld'} level ${level ? level.value[0] : 'none'}${list ? ' and a list' : ''}`;
        counts[key] = (counts[key] ?? 0) + 1;
        if (wanted ? shown++ < 14 : level?.value[0] === 12 || !anld) console.log(path.split('/').at(-1), key, JSON.stringify(characters.text.slice(start, at).slice(0, 24)), 'style', characters.paragraph(at).style, anld ? Array.from(anld.value.subarray(0, 40), (byte) => byte.toString(16).padStart(2, '0')).join(' ') : '');
      }
      start = at + 1;
    }
  } catch { /* told by the other script */ }
}
console.log(counts);
