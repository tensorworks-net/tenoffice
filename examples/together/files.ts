// A storage for a room in a directory. What it has said to be written is written, also if the power fails the moment after.
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Storage } from '@tensorworks-net/tenoffice/collab';

const claimed = new Set<string>();         // in this process. Two servers must not have the same directory

export function filesIn(directory: string): Storage {
  // A file that is new or has a new name is only sure to be there when the directory has been written as well.
  const settle = async (): Promise<void> => {
    if (process.platform === 'win32') return; // where one cannot do that, nor need to
    const handle = await open(directory);
    await handle.sync().finally(() => handle.close());
  };
  const put = async (path: string, flags: 'w' | 'a', bytes: Uint8Array): Promise<void> => {
    const handle = await open(path, flags);
    try {
      await handle.writeFile(bytes);
      await handle.datasync();
    } finally {
      await handle.close();
    }
  };
  const known = new Set<string>();         // files that are there for certain
  return {
    async read(name) {
      try {
        return new Uint8Array(await readFile(join(directory, name)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
    // The new one takes the place of the old one all at once.
    async write(name, bytes) {
      await mkdir(directory, { recursive: true });
      const path = join(directory, name);
      await put(`${path}.new`, 'w', bytes);
      await rename(`${path}.new`, path);
      await settle();
    },
    async append(name, bytes) {
      await put(join(directory, name), 'a', bytes);
      if (known.has(name)) return;
      await settle();
      known.add(name);
    },
    async remove(name) {
      known.delete(name);
      await rm(join(directory, name), { force: true });
    },
    names: async () => (await readdir(directory).catch(() => [])).filter((name) => !name.endsWith('.new')),
    async claim(name) {
      const path = join(directory, name);
      if (claimed.has(path)) return undefined;
      claimed.add(path);
      return () => void claimed.delete(path);
    },
  };
}
