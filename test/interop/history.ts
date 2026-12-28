import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
import type { App } from '../../tools/documents.ts';
import { collection, origins } from './origins.ts';

export interface Fixture {
  readonly sha256: string;
  readonly app: App;
  readonly format: string;
  readonly file: string;
  readonly issues: readonly string[];
  readonly labels: readonly string[];
  readonly source: string;
  readonly collection?: string;
  readonly test?: string;
  readonly changed?: string;               // last commit touching this path at the pinned revision
  readonly commit?: string;
}

export interface OfficeReference {
  readonly pdf: string;
  readonly rendered: string;
  readonly pages: readonly { width: number; height: number }[];
}

// One save in the source format (XLT is handled by the XLS writer). Non-OOXML
// sources also go through the application's usual Office XML format.
export const officeFormat = { word: 'docx', sheets: 'xlsx', slides: 'pptx', visio: 'vsdx' } as const;
export function targets({ app, format }: Pick<Fixture, 'app' | 'format'>): string[] {
  const same = format === 'xlt' ? 'xls' : format;
  return /^(?:doc[xm]|dot[xm]|xls[xm]|xlt[xm]|p(?:pt|ot|ps)[xm])$/.test(format) ? [same] : [same, officeFormat[app]];
}

// Page sizes in points as measured in Office's PDFs. The PDF itself stays in the lab.
export function references(rows: readonly Fixture[]): Map<string, OfficeReference> {
  const files = new Set(rows.map((f) => f.sha256)), found = new Map<string, OfficeReference>();
  for (const line of readFileSync(new URL('./office.tsv', import.meta.url), 'utf8').trimEnd().split('\n')) {
    const [hash, pdf, rendered, sizes, ...extra] = line.trimEnd().split('\t');
    assert.ok(hash && files.has(hash) && !found.has(hash) && pdf && rendered && sizes && !extra.length, line);
    assert.match(pdf, /^[a-f0-9]{64}$/);
    assert.ok(Number.isFinite(Date.parse(rendered)));
    const pages = sizes.split(',').map((size) => {
      assert.match(size, /^\d+(?:\.\d+)?x\d+(?:\.\d+)?$/);
      const [width, height] = size.split('x').map(Number);
      assert.ok(width && height);
      return { width, height };
    });
    found.set(hash, { pdf, rendered, pages });
  }
  return found;
}

export function tracker(id: string): string {
  const [name, number] = id.split('#');
  return (name === 'i' ? 'https://bz.apache.org/ooo/show_bug.cgi?id=' :
    name === 'bnc' ? 'https://bugzilla.suse.com/show_bug.cgi?id=' : 'https://bugs.documentfoundation.org/show_bug.cgi?id=') + number;
}

// Attachment IDs are evidence only for the issue and the exact bytes compared in attachments.ts.
export function attachments(rows: readonly Fixture[]): Map<string, string[]> {
  const keys = new Set(rows.flatMap((row) => row.issues.filter((id) => /^(tdf|fdo)#/.test(id)).map((id) => row.sha256 + ':' + id.slice(4))));
  const links = new Map<string, string[]>();
  for (const line of readFileSync(new URL('./attachments.tsv', import.meta.url), 'utf8').trimEnd().split('\n')) {
    const [hash, issue, id] = line.trimEnd().split('\t');
    const key = hash + ':' + issue;
    assert.ok(keys.has(key) && id && /^\d+$/.test(id), 'Unmatched attachment ' + line);
    const list = links.get(key) ?? [];
    list.push('https://bugs.documentfoundation.org/attachment.cgi?id=' + id);
    links.set(key, list);
  }
  return links;
}

const release = /^libreoffice-\d+(?:\.\d+){3}\//;
export const releaseFile = (file: string): boolean => release.test(file);
export const fixtureRoot = (file: string): string =>
  releaseFile(file) ? join(LAB, 'cache', 'interop') : join(LAB, 'corpus');

const manifests = () => ['history.tsv', 'releases.tsv'].map((name) =>
  readFileSync(new URL(name, import.meta.url), 'utf8').trimEnd()).join('\n');

export function inventory(text = manifests()): Fixture[] {
  const roots = new Map<string, string>(), seen = new Set<string>(), rows: Fixture[] = [];
  for (const line of text.trimEnd().split('\n')) {
    const [hash, app, format, ids, labels, test, file, ...rest] = line.trimEnd().split('\t');
    if (hash === '#' && app && format && ids) {
      assert.match(format, /^https:\/\/github\.com\/[\w-]+\/[\w-]+$/);
      assert.match(ids, /^[a-f0-9]{40}$/);
      roots.set(app, format + '/blob/' + ids + '/');
      continue;
    }
    assert.ok(file && hash && format && ids && labels && test && (rest.length === 0 || rest.length === 2), 'Missing inventory fields in ' + line);
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.ok(app === 'word' || app === 'slides' || app === 'sheets');
    assert.ok(!seen.has(file), 'Duplicate document ' + file);
    seen.add(file);
    const [project, ...parts] = file.split('/'), base = roots.get(project!);
    assert.ok(base && parts.length && parts.every((part) => part && part !== '.' && part !== '..' && !part.includes('\\')), file);
    const issues = ids === '-' ? [] : ids.split(',');
    for (const id of issues) assert.match(id, /^(tdf|fdo|i|bnc)#\d+$/);
    const group = collection(file);
    const [changed, revision] = rest;
    if (rest.length) {
      assert.match(revision!, /^[a-f0-9]{40}$/);
      assert.match(changed!, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(new Date(changed!).toISOString().slice(0, 10), changed);
    }
    assert.ok(issues.length || test !== '-' || group || origins.has(file), 'No source for ' + file);
    rows.push({ sha256: hash, app, format, file, issues, labels: labels === '-' ? [] : labels.split(','),
      ...(changed && { changed, commit: base.split('/blob/')[0] + '/commit/' + revision }),
      source: base + parts.map(encodeURIComponent).join('/'), ...(group && { collection: group }), ...(test !== '-' && { test: base + test }) });
  }
  assert.ok(rows.length, 'Empty history inventory');
  return rows;
}
