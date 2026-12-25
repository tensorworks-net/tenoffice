// Whether a Word document can be laid out, painted, put right, written and read again without an error, and soon, whatever
// strangers have put into it: for src/word/edit/fits.fuzz.test.ts and test/word-strangers.corpus.ts.
import { applyAll } from '../src/core/document/op.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { fits } from '../src/word/edit/fits.ts';
import { repair, validate } from '../src/word/edit/index.ts';
import { read, write, type WordFormat } from '../src/word/index.ts';
import { layoutDocument, loadPainters, paintPage } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';

const MOST = 5000; // milliseconds for one thing, of the processor's time: others may be at work as well
const working = (): number => process.cpuUsage().user / 1000;
const FORMATS: readonly WordFormat[] = ['docx', 'odt', 'rtf', 'doc', 'html', 'md', 'txt'];

// What went wrong, by what was being done; nothing if all went well.
export async function troubleWith(document: WordDocument, fonts: Fonts, formats: readonly WordFormat[] = FORMATS): Promise<string | undefined> {
  let doing = '', since = working(), slow: string | undefined;
  const now = (name: string): void => {
    const time = working();
    if (time - since > MOST) slow ??= `${doing} took ${Math.round(time - since)} ms`;
    doing = name;
    since = time;
  };
  const show = async (shown: WordDocument): Promise<void> => {
    const layout = layoutDocument(shown, { fonts, ...await loadPainters(shown) }).finish();
    for (const page of layout.pages.slice(0, 20)) paintPage(layout.context, page);
  };
  try {
    now('laying out');
    await show(document);
    for (const format of formats) {
      now(`writing ${format}`);
      const data = await write(document, format);
      now(`reading the ${format}`);
      if (format !== 'txt' && format !== 'md') await read(data);
    }
    now('repairing');
    const edits = repair(document), mended = applyAll(document, edits), [wrong] = validate(mended);
    if (wrong) return `not repaired: ${JSON.stringify(wrong)}`;
    for (const op of edits) if ('set' in op && !fits(op.path.map((key) => (typeof key === 'number' ? '*' : key)), op.set)) return `the repair does not fit: ${op.path.join('/')}`;
    if (edits.length) { now('laying out what was repaired'); await show(mended); }
    now('');
    return slow;
  } catch (error) {
    const lines = String((error as Error).stack).split('\n'), first = lines.findIndex((line) => line.startsWith('    at '));
    return `${doing}: ${[lines[0], ...lines.slice(first, first + 4).map((line) => line.trim().replace(/\(?file:.*\/repo\//, '('))].join(' ').slice(0, 420)}`;
  }
}
