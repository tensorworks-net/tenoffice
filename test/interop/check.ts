import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DocumentError, pagesOf, read, write, type AnyDocument } from '../../src/index.ts';
import { fontsFor } from '../../src/core/fonts/document-fonts.ts';
import { labHyphens } from '../../tools/fonts/hyphens.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import { targets, type Fixture, type OfficeReference } from './history.ts';
import type { Stage } from './example.ts';
import { cases, rejections } from './cases.ts';
import { aggregate, calcSource, type CalcResult } from './calc.ts';
import { differences, type Difference } from './compare.ts';
import { permitsVba, projects } from './projects.ts';

export interface Task {
  readonly root: string;
  readonly fixture: Fixture;
  readonly copy?: string;
  readonly reference?: OfficeReference;
  readonly output?: string;
}
export interface Problem extends Difference {
  readonly stage: string;
  readonly count?: number;
}
export interface Result {
  calc?: CalcResult[];
  refused?: boolean;
  matchedPages?: number;
  validators?: string[];
  inherited?: Problem[];
  officeExceptions?: Problem[];
  checks: number;
  readonly saved: string[];
  readonly problems: Problem[];
}

const save = write as (doc: AnyDocument, format: string) => Promise<Uint8Array>;
const message = (error: unknown) => String(error).replace(/\s+/g, ' ').slice(0, 360);
let hyphens: ReturnType<typeof labHyphens> | undefined;
async function layout(document: AnyDocument): Promise<Page[]> {
  const { labFonts } = await import('../../tools/lab-fonts.ts');
  const fonts = fontsFor(document, labFonts({ likeOffice: true, lineMeasures: 'windows', fallbacks: [] }));
  return Array.from(await pagesOf(document, { fonts, now: new Date('2025-01-01T12:00:00Z'),
    ...(document.kind === 'word' && document.settings.hyphenation?.auto && { hyphenate: hyphens ??= labHyphens() }),
  }));
}

export async function run({ root, fixture, copy, reference, output }: Task): Promise<Result> {
  const { file, sha256, app, format } = fixture;
  const result: Result = { checks: 0, saved: [], problems: [] };
  const fail = (stage: string, error: unknown) => result.problems.push({
    stage, what: error instanceof DocumentError ? error.reason : 'error', detail: message(error),
  });
  const check = async (doc: AnyDocument, stage: Stage) => {
    if (calcSource(fixture) && doc.kind === 'sheets') {
      try { (result.calc ??= []).push(await aggregate(doc, stage)); }
      catch (error) { fail('Calc B3 on ' + stage, error); }
    }
    let pages: Promise<Page[]> | undefined;
    for (const { check, title, office } of cases.get(file) ?? []) {
      if (stage === 'office' && !office) continue;
      try {
        await check(doc, stage, (alternate) => alternate ? layout(alternate) : pages ??= layout(doc));
        result.checks++;
      } catch (error) {
        result.problems.push({ stage, what: title, detail: message(error) });
      }
    }
  };

  const data = await readFile(join(root, copy ?? file));
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw Error('SHA-256 differs from inventory');
  const expected = rejections.get(file);
  let original: AnyDocument;
  try {
    original = await read(data, { name: file });
    if (original.kind !== app) throw Error('Opened as ' + original.kind + ', expected ' + app);
  } catch (error) {
    if (expected && error instanceof DocumentError && error.reason === expected.reason && error.name === expected.name && error.message === expected.message) {
      result.refused = true;
      return result;
    }
    fail('read', error);
    return result;
  }
  if (expected) {
    result.problems.push({ stage: 'read', what: 'unexpected success', detail: 'Expected ' + expected.message });
    return result;
  }
  await check(original, 'read');
  if (reference) {
    try {
      // Use the original PDF export date, Excel printer and Word markup settings from tools/compare.
      process.env.AGAINST = 'office';
      const { layOut } = await import('../../tools/compare/ours.ts');
      const pages = await layOut({ document: original, app, format, warnings: [] }, reference.pages.length + 1,
        { likeLibreOffice: true, now: new Date(reference.rendered), fileName: sha256 + '.' + format });
      if (pages.length !== reference.pages.length) throw Error('Expected ' + reference.pages.length + ' pages, got ' + pages.length);
      for (const [i, page] of pages.entries()) {
        const { width, height } = reference.pages[i]!;
        if (!(Math.abs(width - page.width) < 1 && Math.abs(height - page.height) < 1))
          throw Error(`Page ${i + 1} expected ${width}×${height} pt, got ${page.width}×${page.height}`);
      }
      result.matchedPages = pages.length;
    } catch (error) { fail('Office 2021 page layout', error); }
  }
  const formats = targets(fixture);
  for (const [i, target] of formats.entries()) {
    let stage = 'write ' + target;
    try {
      // Shown CSV dates can omit seconds. Request the full numeric values when comparing cell data.
      const bytes = target === 'csv' && original.kind === 'sheets' ? await write(original, 'csv', { values: 'full' }) : await save(original, target);
      // The final save is the Office XML package, including templates and macro-enabled variants.
      if (output && i === formats.length - 1) await writeFile(output, bytes);
      stage = 'reopen ' + target;
      // CSV and SYLK derive their sheet names from the file name.
      const reopened = await read(bytes, { name: i === 0 ? file : 'saved.' + target });
      if (reopened.kind !== app) throw Error('Reopened as ' + reopened.kind);
      result.saved.push(target);
      stage = 'compare ' + target;
      if (format === target && permitsVba(target) && projects(data).join() !== projects(bytes).join())
        result.problems.push({ stage, what: 'VBA', detail: 'Embedded project or signature bytes changed' });
      for (const difference of differences(original, reopened, target)) result.problems.push({ stage, ...difference });
      await check(reopened, i === 0 ? 'saved' : 'office');
    } catch (error) { fail(stage, error); }
  }
  return result;
}
