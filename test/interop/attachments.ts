// Optional provenance audit. Compare the sample bytes with public Bugzilla attachments.
// Only download candidates of the same size. No attachment is executed, unpacked or saved.
import { createHash } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { LAB } from '../../tools/corpus/source.ts';
import { inventory } from './history.ts';

interface Attachment { id: number; size: number; data?: string }
interface Records { bugs: Record<number, Attachment[]>; attachments: Record<number, Attachment> }
const out = process.argv[2];
if (!out) throw Error('Specify the TSV output path');
const byIssue = new Map<number, Map<number, Set<string>>>();
for (const { file, sha256, issues, labels } of inventory()) {
  if (!labels.length) continue; // no public Bugzilla record matched this name
  for (const issue of issues) if (/^(tdf|fdo)#/.test(issue)) {
    const number = Number(issue.slice(4)), sizes = byIssue.get(number) ?? new Map<number, Set<string>>();
    const { size } = await stat(join(LAB, 'corpus', file));
    if (size > 2_000_000) continue;
    const hashes = sizes.get(size) ?? new Set<string>();
    sizes.set(size, hashes.add(sha256));
    byIssue.set(number, sizes);
  }
}

async function ask([first, ...others]: number[], files: boolean): Promise<Records> {
  const path = files ? 'attachment/' + first : first + '/attachment';
  const params = new URLSearchParams({ include_fields: files ? 'id,data' : 'id,size' });
  for (const id of others) params.append(files ? 'attachment_ids' : 'ids', String(id));
  await wait(800);
  const response = await fetch('https://bugs.documentfoundation.org/rest/bug/' + path + '?' + params, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw Error('Bugzilla HTTP ' + response.status + ' for ' + path);
  return await response.json() as Records;
}

const ids = Array.from(byIssue.keys()).sort((a, b) => a - b), matches = new Set<string>();
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50);
  const { bugs } = await ask(batch, false);
  const candidates: [id: number, issue: number, hashes: Set<string>][] = [];
  for (const issue of batch) for (const { id, size } of bugs[issue] ?? []) {
    const hashes = byIssue.get(issue)!.get(size);
    if (hashes) candidates.push([id, issue, hashes]);
  }
  for (let j = 0; j < candidates.length; j += 16) {
    const group = candidates.slice(j, j + 16);
    const { attachments } = await ask(group.map(([id]) => id), true);
    for (const [id, issue, hashes] of group) {
      const data = attachments[id]?.data;
      if (!data) throw Error('No data for attachment ' + id);
      const sha = createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
      if (hashes.has(sha)) matches.add([sha, issue, id].join('\t'));
    }
  }
  console.log(i + batch.length, 'reports checked,', matches.size, 'byte-for-byte matches');
  if (matches.size) await writeFile(out, [...matches].sort().join('\n') + '\n');
}
