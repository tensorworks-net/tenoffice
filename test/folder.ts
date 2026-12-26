// The files of a folder in place of those of the corpus, for scripts that are to run where the corpus is not.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import type { corpus } from '../tools/documents.ts';

type Listed = Pick<Awaited<ReturnType<typeof corpus>>[number], 'path' | 'format' | 'sha256' | 'flags'>;

// The hash is that of the name: it only has to be another one for each.
export const filesIn = (folder: string): Listed[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => {
  const path = relative(folder, join(parentPath, name));
  return { path, format: extname(name).slice(1).toLowerCase(), sha256: createHash('sha256').update(path).digest('hex'), flags: [] };
});
