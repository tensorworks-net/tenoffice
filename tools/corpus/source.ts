/**
 * Fetches files from a public source (a git repository, archives, plain URLs, a Debian package or a local directory)
 * into a directory of their own. Everything resumes: downloads continue where they stopped, a finished source is
 * skipped until its definition changes. Fetched files are data; nothing here runs them.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

/** Where the lab lives; every tool takes its default paths from here. */
export const LAB = process.env.LAB ?? join(homedir(), 'tenoffice');

/** Sent instead of a tool's own name, which some hosts refuse. */
export const AGENT = process.env.AGENT ?? 'Mozilla/5.0 (compatible; fetch-client/1.0)';

export const OFFICE_EXTENSIONS =
  'docx,docm,dotx,dotm,doc,dot,rtf,odt,ott,fodt,epub,pages,xlsx,xlsm,xltx,xltm,xlsb,xls,xlt,ods,ots,fods,csv,tsv,slk,dif,numbers,' +
  'pptx,pptm,potx,potm,ppsx,ppsm,ppt,pot,pps,odp,otp,fodp,key';

export const OFFICE_FILES = `**/*.{${OFFICE_EXTENSIONS}}`;

export interface Source {
  /** Directory under the target, and the source's name in the index. */
  name: string;
  /** SPDX identifier where there is one, else a few words. */
  license: string;
  /** Globs over the paths inside the source: `**`, `*`, `?`, `{a,b}`, case-insensitive. Default: every office file. */
  include?: string[];
  exclude?: string[];
  /** Keep at most this many files, spread evenly over the sorted list. */
  limit?: number;
  /** Put every file directly in the source's directory. */
  flatten?: boolean;
  /** What the source itself says about some of its files: flag to globs. */
  flags?: Record<string, string[]>;
  /** Password to the globs of the encrypted files it opens. */
  passwords?: Record<string, string[]>;
  note?: string;

  /** Exactly one of these says where the files are. */
  git?: { url: string; commit: string };
  archives?: string[];
  urls?: string[];
  deb?: string;
  directory?: string;
}

export interface FetchOptions {
  /** Each source gets a directory in here. */
  target: string;
  /** Downloads, git directories and the marks of finished sources. */
  cache?: string;
  log?: (line: string) => void;
  /** Works on a source's directory before it is put in place. */
  finish?: (directory: string, source: Source) => Promise<void>;
}

export interface FetchResult {
  source: string;
  files: number;
  skipped: boolean;
}

const WILDCARDS: Record<string, string> = {
  '**/': '(?:.*/)?',
  '**': '.*',
  '*': '[^/]*',
  '?': '[^/]',
  '{': '(?:',
  ',': '|',
  '}': ')',
};

/** A regular expression for a glob of `**`, `*`, `?` and `{a,b}`, ignoring case. */
export function globPattern(glob: string): RegExp {
  const pattern = glob.replace(/\*\*\/|\*\*|[*?{},]|[\\^$.|+()[\]]/g, (token) => WILDCARDS[token] ?? `\\${token}`);
  return new RegExp(`^${pattern}$`, 'i');
}

export function matcher(globs: string[]): (path: string) => boolean {
  const patterns = globs.map(globPattern);
  return (path) => patterns.some((pattern) => pattern.test(path));
}

/** The source's own choice among `paths`: include, exclude, limit. */
export function select(source: Source, paths: string[]): string[] {
  const included = matcher(source.include ?? [OFFICE_FILES]);
  const excluded = matcher(source.exclude ?? []);
  const chosen = paths.filter((path) => included(path) && !excluded(path)).sort();
  const { limit } = source;
  if (!limit || chosen.length <= limit) return chosen;
  return Array.from({ length: limit }, (_, i) => chosen[Math.floor((i * chosen.length) / limit)]!);
}

export interface RunOptions {
  input?: string;
  cwd?: string;
  env?: Record<string, string>;
  /** Milliseconds, after which the command and its children are killed. */
  timeout?: number;
  /** Do not throw on a non-zero exit. */
  lenient?: boolean;
}

export interface RunResult {
  code: number | null;
  /** What ended it, when it did not exit by itself. */
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs a program without a shell and collects its output. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = options.timeout
      ? setTimeout(() => {
          timedOut = true;
          try {
            process.kill(-child.pid!, 'SIGKILL');
          } catch {
            // It ended in the meantime.
          }
        }, options.timeout)
      : undefined;
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const result = { code, signal, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString(), timedOut };
      if ((code !== 0 || timedOut) && !options.lenient) {
        fail(new Error(`${command} ${args.slice(0, 6).join(' ')}: exit ${code}\n${result.stderr.slice(-2000)}`));
      } else done(result);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '');
  });
}

/** Tries again after a failure, waiting longer each time: the line may be down for minutes. */
export async function retry<T>(what: () => Promise<T>, { attempts = 8, wait = 5000 } = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await what();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((next) => setTimeout(next, wait * attempt));
    }
  }
}

/** Runs `work` over `items`, at most `width` at a time. */
export async function pool<T>(
  items: Iterable<T>,
  width: number,
  work: (item: T, worker: number) => Promise<void>,
): Promise<void> {
  const queue = [...items].values();
  await Promise.all(
    Array.from({ length: width }, async (_, worker) => {
      for (const item of queue) await work(item, worker);
    }),
  );
}

export const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

export async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** Every regular file below a directory, relative to it. Links are left out. */
export async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

/** Downloads to `file`, continuing a partial download. */
export async function download(url: string, file: string): Promise<void> {
  if (await exists(file)) return;
  await mkdir(dirname(file), { recursive: true });
  const part = `${file}.part`;
  await retry(async () => {
    const args = ['-fsSL', '-A', AGENT, '--connect-timeout', '20', '--speed-limit', '1000', '--speed-time', '60'];
    const { code, stderr } = await run('curl', [...args, '-C', '-', '-o', part, url], { lenient: true });
    // 33 and 36: the server cannot continue; 416 (22): the partial file does not fit. Start over.
    if (code === 33 || code === 36 || (code === 22 && stderr.includes('416'))) await rm(part, { force: true });
    if (code !== 0) throw new Error(`${url}: curl exit ${code} ${stderr.trim()}`);
  });
  await rename(part, file);
}

/** Unpacks an archive (zip, 7z, tar.*, deb) into a new directory. */
export async function unpack(archive: string, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  if (/\.deb$/i.test(archive)) await run('dpkg-deb', ['-x', archive, directory]);
  else if (/\.(tar(\.\w+)?|tgz)$/i.test(archive)) await run('tar', ['-xf', archive, '-C', directory, '--no-same-owner']);
  // 7z exits with 1 for warnings, such as a name it had to change.
  else {
    const { code, stderr } = await run('7z', ['x', '-y', '-bd', '-p', `-o${directory}`, archive], { lenient: true });
    if (code !== 0 && code !== 1) throw new Error(`${archive}: 7z exit ${code} ${stderr.slice(-500)}`);
  }
  // Archives may bring directories nobody can enter.
  await run('chmod', ['-R', 'u+rwX,go-w', directory], { lenient: true });
}

const git = (directory: string, args: string[], options: RunOptions = {}) =>
  run(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.symlinks=false',
      '-c',
      'protocol.file.allow=never',
      `--git-dir=${directory}`,
      ...args,
    ],
    {
      ...options,
      env: { GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_LFS_SKIP_SMUDGE: '1' },
    },
  );

/** Checks out only the chosen files of one commit, without the rest of the repository or its history. */
async function fetchGit(source: Source, target: string, cache: string): Promise<number> {
  const { url, commit } = source.git!;
  const directory = join(cache, 'git', `${source.name}.git`);
  if (!(await exists(join(directory, 'HEAD')))) await run('git', ['init', '-q', '--bare', directory]);
  await git(directory, ['config', 'remote.origin.url', url]);
  await git(directory, ['config', 'remote.origin.promisor', 'true']);
  await git(directory, ['config', 'remote.origin.partialclonefilter', 'blob:none']);
  await retry(() => git(directory, ['fetch', '-q', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', commit]));

  const objects = new Map<string, string>();
  const tree = await git(directory, ['ls-tree', '-r', '-z', commit]);
  for (const line of tree.stdout.split('\0')) {
    const match = /^100\d+ blob (\w+)\t(.*)$/s.exec(line);
    if (match) objects.set(match[2]!, match[1]!);
  }
  const paths = select(source, [...objects.keys()]);

  // Ask for the contents in batches: one by one, as a plain checkout would, takes hours.
  const batch = 500;
  for (let i = 0; i < paths.length; i += batch) {
    const part = paths.slice(i, i + batch);
    const wanted = [...new Set(part.map((path) => objects.get(path)!))];
    await retry(() =>
      git(
        directory,
        [
          '-c',
          'fetch.negotiationAlgorithm=noop',
          'fetch',
          '-q',
          'origin',
          '--no-tags',
          '--no-write-fetch-head',
          '--filter=blob:none',
          '--stdin',
        ],
        { input: `${wanted.join('\n')}\n` },
      ),
    );
    await retry(() =>
      git(directory, [`--work-tree=${target}`, 'checkout', '-q', '-f', commit, '--pathspec-from-file=-', '--pathspec-file-nul'], {
        input: part.join('\0'),
      }),
    );
  }
  return paths.length;
}

/** Copies the chosen files of a directory. */
/** Takes over the files that count. Those in a temporary directory are moved: on a busy disk, copying gigabytes takes hours. */
async function pick(source: Source, from: string, target: string, transfer: typeof copyFile | typeof rename = copyFile): Promise<number> {
  const paths = select(source, await listFiles(from));
  for (const path of paths) {
    const to = join(target, source.flatten ? basename(path) : path);
    await mkdir(dirname(to), { recursive: true });
    await transfer(join(from, path), to);
  }
  return paths.length;
}

async function withTemporary<T>(work: (directory: string) => Promise<T>): Promise<T> {
  const parent = process.env.TMPDIR ?? join(LAB, 'tmp');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'fetch-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const fileName = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').pop()!);

async function fetchFiles(source: Source, target: string, cache: string): Promise<number> {
  const downloads = join(cache, 'downloads', source.name);
  if (source.git && !source.flatten) return fetchGit(source, target, cache);
  if (source.directory) return pick(source, source.directory, target);
  if (source.urls) {
    for (const url of source.urls) await download(url, join(downloads, fileName(url)));
    return pick({ include: ['**'], ...source }, downloads, target);
  }
  return withTemporary(async (temporary) => {
    if (source.git) {
      await fetchGit(source, temporary, cache);
      return pick(source, temporary, target, rename);
    }
    const unpacked = join(temporary, 'unpacked');
    if (source.deb) {
      await retry(() => run('apt-get', ['download', '-q', source.deb!], { cwd: temporary }));
      for (const name of await readdir(temporary)) await unpack(join(temporary, name), unpacked);
    }
    const urls = source.archives ?? [];
    for (const url of urls) {
      const archive = join(downloads, fileName(url));
      // An archive of several gets a directory with its name, so that equal paths do not collide.
      const directory = urls.length > 1 ? join(unpacked, basename(archive).replace(/\.[^.]+$/, '')) : unpacked;
      await retry(
        async () => {
          await download(url, archive);
          await rm(directory, { recursive: true, force: true });
          // What does not unpack was damaged on the way: fetch it again.
          await unpack(archive, directory).catch(async (error) => {
            await rm(archive);
            throw error;
          });
        },
        { attempts: 2 },
      );
    }
    return pick(source, unpacked, target, rename);
  });
}

/** Fetches one source into `<target>/<name>`, unless that was already done with the same definition. */
export async function fetchSource(source: Source, options: FetchOptions): Promise<FetchResult> {
  const { target, cache = join(LAB, 'cache'), log = () => {}, finish = async () => {} } = options;
  const directory = join(target, source.name);
  const mark = join(cache, 'done', `${basename(resolve(target))}-${source.name}.json`);
  const { flags, passwords, note, license, ...definition } = source;
  const wanted = JSON.stringify(definition);
  const done = await readFile(mark, 'utf8').then(JSON.parse, () => undefined);
  if (done?.definition === wanted && (await exists(directory))) return { source: source.name, files: done.files, skipped: true };

  log(`${source.name}: fetching`);
  // Built beside the old directory and put in its place at the end: others may be reading it. What was downloaded
  // stays in the cache, so starting over is cheap.
  const fresh = `${directory}.part`;
  await rm(fresh, { recursive: true, force: true });
  await mkdir(fresh, { recursive: true });
  const files = await fetchFiles(source, fresh, cache);
  if (!files) throw new Error('no file matches its globs');
  await finish(fresh, source);
  await rm(`${directory}.old`, { recursive: true, force: true });
  if (await exists(directory)) await rename(directory, `${directory}.old`);
  await rename(fresh, directory);
  await rm(`${directory}.old`, { recursive: true, force: true });
  await mkdir(dirname(mark), { recursive: true });
  await writeFile(mark, JSON.stringify({ definition: wanted, files }));
  log(`${source.name}: ${files} files`);
  return { source: source.name, files, skipped: false };
}

export interface FetchAllResult {
  fetched: FetchResult[];
  failed: { source: string; error: string }[];
}

/** Fetches every source, several at a time; one that fails does not stop the others. */
export async function fetchSources(sources: Source[], options: FetchOptions & { width?: number }): Promise<FetchAllResult> {
  const result: FetchAllResult = { fetched: [], failed: [] };
  await pool(sources, options.width ?? 3, async (source) => {
    try {
      result.fetched.push(await fetchSource(source, options));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      result.failed.push({ source: source.name, error: text });
      options.log?.(`${source.name}: FAILED ${text}`);
    }
  });
  return result;
}
