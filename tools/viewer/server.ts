// Serves a page that opens documents with tenoffice in the browser. It is a harness for us, not a product.
//
//   ./dev node tools/viewer/server.ts [--port 5300]     then, from here: ssh -L 5300:localhost:5300 server1
//
// Whatever `./dev` brings over is bundled again by itself; reload the page to see it.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { basename, extname, join, normalize } from 'node:path';
import { parseArgs } from 'node:util';
import { context, type Plugin } from 'esbuild';
import { openFonts, writeSfnt } from '../../src/core/fonts/sfnt.ts';
import { APPS, findDocuments, moduleFile, readerDirectories } from '../documents.ts';

const TYPES: Readonly<Record<string, string>> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.map': 'application/json' };

// The module that knows how to load each reader and layout, of those that have been written.
const applications: Plugin = {
  name: 'applications',
  setup(build) {
    build.onResolve({ filter: /^tenoffice:applications$/ }, () => ({ path: 'applications', namespace: 'tenoffice' }));
    build.onLoad({ filter: /.*/, namespace: 'tenoffice' }, () => {
      const load = (file: string) => `() => import(${JSON.stringify(file)})`;
      const readers = readerDirectories().map(({ extension, app, file }) => `${JSON.stringify(extension)}: { app: '${app}', read: ${load(file)} }`);
      const layouts = APPS.flatMap((app) => { const file = moduleFile(app, 'layout'); return file ? [`${app}: ${load(file)}`] : []; });
      return { contents: `export const readers = { ${readers.join(', ')} };\nexport const layouts = { ${layouts.join(', ')} };`, resolveDir: import.meta.dirname };
    });
  },
};

// A file that someone has not written yet costs only what needs it, when that is loaded.
const unwritten: Plugin = {
  name: 'unwritten',
  setup(build) {
    build.onResolve({ filter: /^\..*\.ts$/ }, ({ path, resolveDir }) => (existsSync(join(resolveDir, path)) ? undefined : { path: join(resolveDir, path), namespace: 'unwritten' }));
    build.onLoad({ filter: /.*/, namespace: 'unwritten' }, ({ path }) => ({ contents: `module.exports = {}; throw new Error(${JSON.stringify(`${path} is not written yet`)});` }));
  },
};

// The first font of a collection, which is the one that browsers take from it. Firefox takes no collections from a page.
const TABLES = ['BASE', 'CFF ', 'GDEF', 'GPOS', 'GSUB', 'OS/2', 'VORG', 'cmap', 'cvt ', 'fpgm', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post', 'prep', 'vhea', 'vmtx'];
function firstOf(collection: Uint8Array): Uint8Array {
  const [font] = openFonts(collection);
  if (!font) return collection;
  return writeSfnt(new Map(TABLES.flatMap((tag) => { const table = font.table(tag); return table ? [[tag, table]] : []; })), font.flavor === 'cff' ? 0x4f54544f : undefined);
}

export async function serve({ port = 0, watch = false } = {}): Promise<{ readonly server: Server; readonly url: string; close(): Promise<void> }> {
  // Kept in memory, for several of these may run at once, each of another copy of the code.
  let scripts: ReadonlyMap<string, Uint8Array> = new Map();
  const kept: Plugin = {
    name: 'kept',
    setup: (build) => build.onEnd(({ outputFiles = [] }) => { scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents])); }),
  };
  const bundler = await context({
    entryPoints: ['page.ts', 'worker.ts'].map((name) => join(import.meta.dirname, name)), outdir: '/app', write: false,
    bundle: true, splitting: true, format: 'esm', target: 'es2024', sourcemap: true, plugins: [applications, unwritten, kept], logLevel: 'warning',
  });
  await bundler.rebuild();
  if (watch) await bundler.watch();

  const within = (root: string, path: string) => readFile(join(root, normalize(`/${path}`)));
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, 'http://localhost');
    try {
      const send = (data: Uint8Array, name: string): void => {
        response.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream', 'x-name': encodeURIComponent(name), 'cache-control': 'no-store' }).end(data);
      };
      if (pathname === '/') return send(await readFile(join(import.meta.dirname, 'index.html')), 'index.html');
      if (pathname === '/fonts.json') return send(await readFile(join(import.meta.dirname, '../reference/fonts.json')), 'fonts.json');
      const script = scripts.get(pathname);
      if (script) return send(script, pathname);
      if (pathname.startsWith('/fonts/')) {
        const font = await within(join(homedir(), 'tenoffice/fonts'), decodeURIComponent(pathname.slice(7)));
        return send(extname(pathname) === '.ttc' ? firstOf(font) : font, pathname);
      }
      if (pathname === '/file') {
        const [file] = await findDocuments(searchParams.get('name') ?? '');
        if (file) return send(await readFile(file.path), basename(file.path));
      }
      response.writeHead(404).end('There is no such thing');
    } catch (error) {
      response.writeHead(404).end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: actual } = server.address() as { port: number };
  return {
    server, url: `http://localhost:${actual}`,
    async close() { server.close(); server.closeAllConnections(); await bundler.dispose(); },
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '5300' } } });
  console.log((await serve({ port: Number(values.port), watch: true })).url);
}
