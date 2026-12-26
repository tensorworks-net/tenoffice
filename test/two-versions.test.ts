// A page that has been open since yesterday, and a server that has got a new version of the library since. Both are there: the
// sources as they are, and a copy of them that says it is one further.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import * as today from '../src/collab/index.ts';
import { plainText, richText, type RichText } from '../src/core/text/text.ts';

type Library = Pick<typeof today, 'Link' | 'Room'>;
interface Page { readonly body: RichText }

const root = join(import.meta.dirname, '..'), out = join(root, 'out'); // which is nobody's, so that nobody clears it away meanwhile
let copy = '', tomorrow: Library = today;
beforeAll(async () => {
  await mkdir(out, { recursive: true });
  copy = await mkdtemp(join(out, 'two-versions-'));
  for (const part of ['core', 'collab']) await cp(join(root, 'src', part), join(copy, 'src', part), { recursive: true, filter: (name) => !name.endsWith('.test.ts') });
  const file = join(copy, 'src/core/edit/change.ts'), text = await readFile(file, 'utf8');
  await writeFile(file, text.replace(/OPERATIONS = (\d+)/, (_, number) => `OPERATIONS = ${Number(number) + 1}`));
  tomorrow = (await import(join(copy, 'src/collab/index.ts'))) as Library;
}, 60_000);
afterAll(() => rm(copy, { recursive: true, force: true }));

// A server and one browser, each with a storage that stays when the version changes.
function world() {
  const server = today.memoryStorage(), browser = today.memoryStorage(), lost: string[] = [];
  let room: today.Room<Page> | undefined;
  return {
    server, lost,
    serve: async ({ Room }: Library, version?: number): Promise<today.Room<Page>> => {
      await room?.close();
      return (room = await Room.open<Page>({ storage: server, original: () => ({ body: richText('Hello') }), every: 1, ...(version && { version }) }));
    },
    page: ({ Link }: Library, version?: number): Promise<today.Link<Page>> => Link.open<Page>({
      storage: browser, every: 1, lost: ({ body }) => void lost.push(plainText(body)), ...(version && { version }),
      connect: () => {
        const [near, far] = today.pair();
        room!.join(far, { person: 'ann' });
        return near;
      },
    }),
  };
}
const write = (link: today.Link<Page>, insert: string): void => link.editor!.apply({ path: ['body'], delta: [{ insert }] });
const textOf = ({ document }: { readonly document: Page }): string => plainText(document.body);
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 5000, interval: 5 });

test('a page from before is told to load again. What is written until then is kept, and the new page sends it', async () => {
  const { serve, page, lost } = world();
  await serve(today);
  const old = await page(today);
  await old.ready;
  write(old, '1 ');
  await until(() => expect(old.state).toMatchObject({ unsaved: 0, isOnline: true, mustReload: false }));

  const room = await serve(tomorrow);
  await until(() => expect(old.state).toMatchObject({ isOnline: false, mustReload: true }));
  write(old, '2 ');
  old.retry();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([textOf(room), old.state.unsaved, old.state.mustReload]).toEqual(['1 Hello', 1, true]);
  await old.close();

  const next = await page(tomorrow);
  await until(() => expect([textOf(room), next.state.unsaved, next.state.mustReload]).toEqual(['2 1 Hello', 0, false]));
  next.editor!.undo();                     // which it can: the steps are from the page before
  await until(() => expect(textOf(room)).toBe('1 Hello'));
  expect(lost).toEqual([]);
  await next.close();
  await room.close();
});

test('a page that is ahead of the server waits for it', async () => {
  const { serve, page } = world();
  await serve(today);
  const link = await page(tomorrow);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(link.state).toMatchObject({ isOnline: false, mustReload: false });
  const room = await serve(tomorrow);
  link.retry();
  await until(() => expect(link.state.isOnline).toBe(true));
  await link.close();
  await room.close();
});

test('what a later version has written an earlier one leaves alone', async () => {
  const { serve, page, server } = world();
  await serve(tomorrow);
  const link = await page(tomorrow);
  await link.ready;
  write(link, '1 ');
  await until(() => expect(link.state.unsaved).toBe(0));
  write(link, '2 ');                       // which nobody will have heard of
  await link.close();
  await expect(serve(today)).rejects.toThrow('a later version');
  expect((await server.names()).filter((name) => name.startsWith('base'))).toHaveLength(1);

  const old = await page(today);           // it is told to load again, and what is in the other seat is not touched
  expect(old.editor).toBeUndefined();
  await old.close();
  const room = await serve(tomorrow), next = await page(tomorrow);
  await until(() => expect([textOf(room), next.state.unsaved]).toEqual(['2 1 Hello', 0]));
  await next.close();
  await room.close();
});

test('an application has a version of its own', async () => {
  const { serve, page } = world(), room = await serve(today, 2), link = await page(today, 1);
  await until(() => expect(link.state.mustReload).toBe(true));
  await link.close();
  await room.close();
});
