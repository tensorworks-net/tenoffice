// Pinned Visio test inputs. Check downloads before saving and cached bytes on every run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '../../src/core/package/zip.ts';

export interface Source {
  readonly file: string;
  readonly hash: string;
  readonly url: string;
  readonly archive?: string;
}
export const digest = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export async function input(root: string, download: boolean | undefined, { hash, file, url, archive }: Source): Promise<Uint8Array> {
  const path = join(root, file);
  if (!existsSync(path) && download) {
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    assert.ok(response.ok, url + ' ' + response.status);
    let bytes = new Uint8Array(await response.arrayBuffer());
    if (archive) {
      assert.equal(digest(bytes), archive, 'Changed archive ' + url);
      bytes = readZip(bytes).get(file)!.read();
    }
    assert.equal(digest(bytes), hash, 'Changed attachment ' + url);
    mkdirSync(root, { recursive: true });
    writeFileSync(path, bytes, { flag: 'wx' });
    return bytes;
  }
  const bytes = readFileSync(path);
  assert.equal(digest(bytes), hash, 'Changed fixture ' + path);
  return bytes;
}
