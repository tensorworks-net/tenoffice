// What of real files is gone after opening and saving them, that no test of ours would miss because no reader looked at it.
//
//   ./dev small node test/losses.corpus.ts docx,xlsx,pptx,odt [part of a path] [--sample 300] [--from 0]
//     In their own format: the parts of the package that are gone, by kind, with the elements that named them; what names a part
//     that is not there; then the elements (with what they are in) and attributes that a file had and has no longer, inside the
//     parts that stayed, with the values they had. Not every one is a loss: some say what is so anyway. `--fewer` also lists what
//     a file has less often than before. And words that nothing in the file has any more, whether a reader saw them or not.
//   ./dev small node test/losses.corpus.ts docx,xlsx,pptx --as odt,ods,odp
//     In another format, each in that at the same place: the properties of our model that a document had and has no longer when what was written is read again, with their values, and
//     words that are missing, and in text documents the numbers of lists that are others. "silent": in so many of these files `onWarning` said nothing at all. Beside it the message that goes
//     with the loss most often, if there is one. A loss may also be the reader's of the other format.
//   Both: which files failed, whether they were refused with a reason, and all warnings.
//   --show 60: so many lines of each list   --least 2: what is gone in so many files at least   --only <text>: losses with this in them,
//   with all files that have them
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { read, write, type AnyDocument } from '../src/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { contentsOf, featuresOf, goesWith, numbersOf, partsGone, type Counts } from './losses.ts';

const { values, positionals: [formats = 'docx', wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  as: { type: 'string' }, sample: { type: 'string', default: '300' }, from: { type: 'string', default: '0' }, show: { type: 'string', default: '60' }, least: { type: 'string', default: '1' }, only: { type: 'string' },
  fewer: { type: 'boolean', default: false }, minutes: { type: 'string', default: '18' },
} });
const end = performance.now() + Number(values.minutes) * 60_000, saveAs = write as (document: AnyDocument, format: string, options: object) => Promise<Uint8Array>;

interface Loss { readonly files: string[]; times: number; silent: number; readonly about: Counts; readonly said: Counts }
type Losses = Map<string, Loss>;
const count = (counts: Counts, key: string, times = 1): void => void counts.set(key, (counts.get(key) ?? 0) + times);

class Report {
  readonly #lists = new Map<string, Losses>();
  readonly #warnings: Counts = new Map();
  files = 0;

  lose(list: string, what: string, file: string, { times = 1, warnings, about = [] }: { readonly times?: number; readonly warnings: ReadonlySet<string>; readonly about?: Iterable<readonly [string, number]> }): void {
    const losses: Losses = this.#lists.get(list) ?? new Map(), loss: Loss = losses.get(what) ?? { files: [], times: 0, silent: 0, about: new Map(), said: new Map() };
    this.#lists.set(list, losses.set(what, loss));
    loss.times += times;
    for (const [name, n] of about) count(loss.about, name, n);
    if (loss.files.at(-1) === file) return;
    loss.files.push(file);
    if (!warnings.size) loss.silent++;
    for (const message of warnings) count(loss.said, message);
  }
  warned(messages: ReadonlySet<string>): void { for (const message of messages) count(this.#warnings, message); }

  // The message that is said where this is lost, and seldom where it is not
  #message({ files, said }: Loss): string {
    const [message, share] = [...said].map(([text, n]): readonly [string, number] => [text, n / files.length - (this.#warnings.get(text)! - n) / Math.max(1, this.files - files.length)]).sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    return share >= 0.4 ? ` | said: ${message.slice(0, 100)}` : '';
  }
  print(): void {
    const { only, least, show } = values;
    for (const [list, losses] of this.#lists) {
      const found = [...losses].filter(([what, { files }]) => files.length >= Number(least) && (!only || what.includes(only))).sort(([, a], [, b]) => b.files.length - a.files.length);
      console.log(`\n## ${list}: ${found.length}`);
      for (const [what, loss] of found.slice(0, Number(show))) {
        const about = [...loss.about].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => `${name} ×${n}`).join(', ');
        console.log(`${String(loss.files.length).padStart(4)} files, ${loss.times} × ${what}${about && `  [${about}]`}${values.as ? `  silent ${loss.silent}` : ''}${this.#message(loss)}\n       ${(only ? loss.files : loss.files.slice(0, 1)).join('\n       ')}`);
      }
    }
    console.log('\n## said');
    for (const [message, n] of [...this.#warnings].sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(4)} files: ${message.slice(0, 200)}`);
  }
}

let report = new Report();
process.on('SIGTERM', () => { report.print(); process.exit(1); });

for (const [at, format] of formats.split(',').entries()) {
  report = new Report();
  const all = (await corpus()).filter((document) => document.format === format && document.path.includes(wanted)), step = Math.max(1, all.length / Number(values.sample)), as = values.as?.split(',')[at] ?? values.as ?? format;
  const chosen = Array.from({ length: Math.min(all.length, Number(values.sample)) }, (_, i) => all[Math.floor(i * step + Number(values.from)) % all.length]!);
  console.log(`\n# ${format}${values.as ? ` as ${as}` : ''}: ${chosen.length} of ${all.length} files`);
  for (const { path, password } of chosen) {
    if (performance.now() > end) { console.log(`the time is up after ${report.files} files`); break; }
    await setImmediate();
    try {
      const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), warnings = new Set<string>(), onWarning = ({ message }: { readonly message: string }): void => void warnings.add(message.replace(/\d+/g, '#').replace(/: .*/, ''));
      const document = await read(data, { name: path, password, onWarning }), saved = await saveAs(document, as, { onWarning });
      report.files++;
      report.warned(warnings);
      if (values.as) {
        const again = await read(saved, { name: `a.${as}` }), [before, after] = [featuresOf(document), featuresOf(again)];
        const isGone = (what: string): boolean => what !== '' && !after.said.has(what);
        for (const [what, n] of before.said) if (isGone(what) && !(what.includes('=') && isGone(what.slice(0, what.indexOf('=')))) && ![...before.within.get(what)!].every(isGone)) report.lose('the document no longer says', what, path, { times: n, warnings, about: before.values.get(what) });
        const words = [...before.words].map(([word, n]) => [word, n - (after.words.get(word) ?? 0)] as const).filter(([, n]) => n > 0);
        if (words.length) report.lose('text', 'words are missing', path, { times: words.reduce((sum, [, n]) => sum + n, 0), warnings, about: words });
        if (document.kind === 'word' && again.kind === 'word') {
          const [numbers, now] = [numbersOf(document), numbersOf(again)], left = new Map<string, number>();
          for (const one of now) count(left, one);
          const others = numbers.flatMap((one, i) => { const known = left.get(one); if (known) left.set(one, known - 1); return known ? [] : [`${one} → ${now[i] ?? 'none'}`]; });
          if (others.length) report.lose('numbers', 'numbers of lists are others', path, { times: others.length, warnings, about: others.map((one) => [one, 1] as const) });
        }
        continue;
      }
      if (password) continue;              // what is in there cannot be looked at from here
      const [before, after] = [contentsOf(data, format), contentsOf(saved, as)], kinds = new Set(after.parts.map(({ kind }) => kind));
      for (const { kind, by, name, size } of partsGone(before, after)) for (const who of by) report.lose('parts that are gone', `${kind} ← ${who}`, path, { warnings, about: [[`${name.split('/').at(-1)!.replace(/\d+/g, '#')} ${size >= 1024 ? `${Math.round(size / 1024)} KB` : `${size} bytes`}`, 1]] });
      const words = [...before.words].filter((word) => !after.words.has(word));
      if (words.length) report.lose('text', 'words are missing', path, { times: words.length, warnings, about: words.map((word) => [word, 1] as const) });
      for (const what of new Set(after.dangling)) if (!before.dangling.includes(what)) report.lose('names a part that is not there', what, path, { warnings });
      for (const [what, n] of before.said) {
        const now = after.said.get(what) ?? 0;
        if (now >= n || !kinds.has(what.slice(0, what.indexOf(' '))) || goesWith(what, after)) continue;
        const lost = [...before.values.get(what) ?? []].map(([value, times]) => [value, times - (after.values.get(what)?.get(value) ?? 0)] as const).filter(([, times]) => times > 0);
        if (!now) report.lose(what.includes('@') ? 'attributes that are gone' : 'elements that are gone', what, path, { times: n, warnings, about: lost });
        else if (values.fewer) report.lose('there less often than before', what, path, { times: n - now, warnings, about: lost });
      }
    } catch (error) {
      const refused = error instanceof DocumentError;
      report.lose('failed', refused ? `refused (${error.reason}): ${error.message}` : `NOT REFUSED: ${error instanceof Error ? error.stack?.split('\n').slice(0, 3).join(' ') : String(error)}`, path, { warnings: new Set() });
    }
  }
  report.print();
}
