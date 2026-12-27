// The old test-files and Online repositories are small enough to trace each
// document to its last change. Read only commit and tree metadata.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const git = (...args: string[]) => execFileSync('git', ['--no-lazy-fetch', '-c', 'credential.helper=', ...args], {
  encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false' }, timeout: 120_000,
});

export function changes(dir: string, project: string, { url, commit }: { url: string; commit: string }) {
  const repo = join(dir, project + '.git');
  if (!existsSync(repo))
    git('clone', '--quiet', '--filter=blob:none', '--bare', '--single-branch', '--no-tags', url + '.git', repo);
  const paths = project === 'libreoffice-online' ? ['test/data', 'cypress_test/data'] : [];
  const log = git('-C', repo, '-c', 'core.quotePath=false', 'log', commit,
    '--format=>%H %cs', '--no-renames', '--name-only', '--date-order', '--', ...paths);
  const entries = new Map<string, [date: string, id: string]>();
  let change: [string, string] | undefined;
  for (const line of log.split('\n')) {
    if (line.startsWith('>')) change = [line.slice(42), line.slice(1, 41)];
    else if (line && change && !entries.has(project + '/' + line)) entries.set(project + '/' + line, change);
  }
  return entries;
}
