// Whether a presentation can be laid out, played, written and read again without an error, and soon, whatever strangers have
// put into it: for the fuzz test and the corpus script of src/slides/edit/fits.ts.
import type { DrawingEnvironment } from '../src/core/drawing/paint/environment.ts';
import { applyAll } from '../src/core/document/op.ts';
import { slideAt, paintSlideAt, stepsOf } from '../src/slides/animate/index.ts';
import { fits, repair, validate } from '../src/slides/edit/index.ts';
import { loadPainters, paintLayout, paintMaster, paintNotes, paintSlide } from '../src/slides/layout/index.ts';
import type { Presentation } from '../src/slides/model.ts';
import { odp } from '../src/slides/odp/index.ts';
import { ppt } from '../src/slides/ppt/index.ts';
import { pptx } from '../src/slides/pptx/index.ts';

export const FORMATS = { pptx, ppt, odp };

// What went wrong, by what was being done; nothing if all went well. `most` is how many milliseconds of the
// processor one thing may take.
export async function troubleWith(document: Presentation, fonts: DrawingEnvironment['fonts'], mostSlides = 6, most = 20_000, formats: readonly (keyof typeof FORMATS)[] = ['pptx']): Promise<string | undefined> {
  let doing = '', since = 0, slow: string | undefined;
  const now = (name: string): void => { const time = process.cpuUsage().user / 1000; if (since && time - since > most) slow ??= `${doing} took ${Math.round(time - since)} ms`; doing = name; since = time; };
  const look = async (presentation: Presentation, which: string): Promise<void> => {
    now(`${which}: loading what paints`);
    const environment = { ...await loadPainters(presentation), fonts };
    for (const slide of presentation.slides.slice(0, mostSlides)) {
      now(`${which}: painting a slide`);
      paintSlide(presentation, slide, environment);
      if (slide.notes) { now(`${which}: painting notes`); paintNotes(presentation, slide, environment); }
      now(`${which}: playing`);
      for (const [step] of stepsOf(presentation, slide).slice(0, 3).entries()) for (const seconds of [0, 0.3, 5]) { slideAt(presentation, slide, step, seconds, environment); paintSlideAt(presentation, slide, step, seconds, environment); }
    }
    for (const id of Object.keys(presentation.layouts).slice(0, mostSlides)) { now(`${which}: painting a layout`); paintLayout(presentation, id, environment); }
    for (const id of Object.keys(presentation.masters).slice(0, mostSlides)) { now(`${which}: painting a master`); paintMaster(presentation, id, environment); }
  };
  try {
    await look(document, 'merged');
    for (const format of formats) {
      now(`merged: writing ${format}`);
      const written = await FORMATS[format].write!(document);
      now(`merged: reading the ${format} that was written`);
      await FORMATS[format].read!(written);
    }
    now('repairing');
    const edits = repair(document), mended = applyAll(document, edits), wrong = [...validate(mended)].find((fault) => !/^the file .* is not there$/s.test(fault));
    if (wrong) return `not repaired: ${wrong}`;
    for (const op of edits) if ('set' in op && !fits(op.path.map((key) => (typeof key === 'number' ? '*' : key)), op.set)) return `the repair does not fit: ${op.path.join('/')}`;
    if (edits.length) {
      await look(mended, 'repaired');
      for (const format of formats) { now(`repaired: writing ${format}`); await FORMATS[format].write!(mended); }
    }
    now('');
    return slow;
  } catch (error) {
    return `${doing}: ${String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim().replace(/\(?file:.*\/repo\//, '(')).join(' ')).slice(0, 420)}`;
  }
}
