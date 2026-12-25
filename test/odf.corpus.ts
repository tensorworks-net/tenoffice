// Reads all OpenDocument files of the corpus, writes them, and reads them again.
//   node test/odf.corpus.ts [--kind odt|ods|odp] [--every 10] [--from 3] [--name part-of-path] [--only read] [--worst 30]
import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { equal } from '../src/core/equal.ts';
import type { Format, OfficeDocument } from '../src/core/document/document.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values } = parseArgs({ options: {
  kind: { type: 'string', default: 'odt' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, name: { type: 'string' }, only: { type: 'string' }, worst: { type: 'string', default: '30' }, worker: { type: 'boolean' },
} });
const FORMATS: Readonly<Record<string, readonly string[]>> = { odt: ['odt', 'ott', 'fodt', 'odm'], ods: ['ods', 'ots', 'fods'], odp: ['odp', 'otp', 'fodp'] };
const DIRECTORIES: Readonly<Record<string, string>> = { odt: 'word/odt', ods: 'sheets/ods', odp: 'slides/odp' };

// Where two values differ: a pattern of the place, without the names and numbers in it, and what is there.
type Difference = readonly [place: string, values: string];
const NAMED: ReadonlySet<string> = new Set(['styles', 'lists', 'listDefinitions', 'headers', 'comments', 'media', 'fonts', 'parts', 'variables', 'custom']);
function* differences(a: unknown, b: unknown, path: readonly string[] = [], within = ''): Generator<Difference> {
  if (equal(a, b)) return;
  const show = (value: unknown): string => (value instanceof Uint8Array ? new TextDecoder().decode(value.subarray(0, 100_000)) : JSON.stringify(value) ?? 'undefined'), [left, right] = [show(a), show(b)];
  let from = 0;
  while (from < left.length && left[from] === right[from]) from++;
  const cut = (text: string): string => (from > 60 ? `…${text.slice(from - 40, from + 120)}` : text.slice(0, 160)), both = `${cut(left)} ≠ ${cut(right)}   [${path.join('.')}]`;
  if (typeof a === 'object' && typeof b === 'object' && a && b && !(a instanceof Uint8Array) && !('equals' in a)) {
    const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return yield [`${within}[length ${a.length < b.length ? '+' : '-'}]`, both];
    for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) if (!(key === 'id' && 'frame' in one) && key !== 'shape') yield* differences(one[key], other[key], [...path, key], `${within}.${Array.isArray(a) ? '#' : NAMED.has(path.at(-1) ?? '') ? '*' : key}`);
    return;
  }
  yield [within, both];
}

interface Result { readonly path: string; readonly status: 'ok' | 'refused' | 'failed' | 'differs'; readonly message?: string; readonly found?: readonly Difference[]; readonly time: number }

async function run(path: string, format: string, password: string | undefined): Promise<Result> {
  const started = performance.now(), module = (await import(`../src/${DIRECTORIES[values.kind]}/index.ts`)) as Record<string, Format<OfficeDocument>>;
  const own = module[format]!, done = (status: Result['status'], message?: string, found?: readonly Difference[]): Result => ({ path, status, ...(message && { message }), ...(found && { found }), time: performance.now() - started });
  let document: OfficeDocument;
  try {
    document = await own.read!(new Uint8Array(readFileSync(path)), password === undefined ? {} : { password });
  } catch (error) {
    return (error as Error).name === 'DocumentError' ? done('refused', (error as Error).message) : done('failed', `read: ${(error as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  }
  if (values.only === 'read') return done('ok');
  try {
    const again = await own.read!(await own.write!(document));
    const found = new Map<string, string>();
    for (const [place, text] of differences(document, again)) if (!found.has(place) && found.size < 60) found.set(place, text);
    return found.size ? done('differs', undefined, [...found]) : done('ok');
  } catch (error) {
    return done('failed', `write: ${(error as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  }
}

if (values.worker) {
  process.on('message', (job: { path: string; format: string; password: string | undefined }) => void run(job.path, job.format, job.password).then((result) => process.send!(result)));
  process.send!('ready');
} else {
  const files = (await corpus()).filter(({ path, format }) => FORMATS[values.kind]!.includes(format) && (!values.name || path.includes(values.name))).filter((_, i) => i % Number(values.every) === Number(values.from) % Number(values.every));
  const results: Result[] = [], queue = [...files], WORKERS = 3, LIMIT = 60_000;
  await Promise.all(Array.from({ length: WORKERS }, () => new Promise<void>((resolve) => {
    const start = (): void => {
      let current: (typeof files)[number] | undefined, timer: NodeJS.Timeout | undefined;
      const child = fork(import.meta.filename, process.argv.slice(2).concat('--worker'), { execArgv: ['--max-old-space-size=1500', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      child.on('message', (message: Result | 'ready') => {
        clearTimeout(timer);
        if (message !== 'ready') results.push(message);
        current = queue.shift();
        if (!current) {
          child.kill();
          return;
        }
        child.send({ path: join(LAB, 'corpus', current.path), format: current.format, password: current.password });
        timer = setTimeout(() => child.kill('SIGKILL'), LIMIT);
      });
      child.on('exit', () => {
        clearTimeout(timer);
        if (!current) return resolve();
        results.push({ path: current.path, status: 'failed', message: 'crashed or took more than a minute', time: LIMIT });
        start();
      });
    };
    start();
  })));
  const count = (status: Result['status']): number => results.filter((result) => result.status === status).length, short = (path: string): string => path.replace(/^.*\/corpus\//, '');
  const times = results.map(({ time }) => time).sort((a, b) => a - b);
  console.log(`${values.kind}: ${results.length} files, ${count('ok')} ok, ${count('differs')} differ, ${count('failed')} failed, ${count('refused')} refused; median ${times[times.length >> 1]?.toFixed(0)} ms, longest ${times.at(-1)?.toFixed(0)} ms`);
  const groups = new Map<string, { readonly text: string; readonly paths: string[] }>(), add = (key: string, text: string, path: string): void => {
    const group = groups.get(key);
    if (group) group.paths.push(short(path));
    else groups.set(key, { text, paths: [short(path)] });
  };
  for (const { path, status, message = '', found = [] } of results) {
    if (message) add(`${status} ${message.replace(/\d+/g, '#').replace(/"[^"]*"/g, '""').slice(0, 90)}`, message, path);
    for (const [place, text] of found) add(place.replace(/(\.blocks\.#(\.rows\.#\.cells\.#\.content)?)+/g, '.blocks.#'), text, path);
  }
  for (const [key, { text, paths }] of [...groups].sort((a, b) => b[1].paths.length - a[1].paths.length).slice(0, Number(values.worst))) console.log(`${paths.length} × ${key}: ${text.slice(0, 420)}\n      ${paths.slice(0, 3).join('\n      ')}`);
  for (const { path, time } of [...results].sort((a, b) => b.time - a.time).slice(0, 5)) console.log(`${time.toFixed(0)} ms ${short(path)}`);
}
