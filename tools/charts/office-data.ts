// Charts whose layout Office itself told: the docx4j project had Excel, Word and PowerPoint lay out some 640 of them and
// published the numbers (Apache License 2.0). They are fetched on the first run; only the data is used.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'https://github.com/plutext/docx4j.git', FOLDER = 'docx4j-chart-render/src/test/resources/charts/render';
const lab = join(homedir(), 'tenoffice/tmp/charts/office/src'), folder = join(lab, FOLDER);

// The folder with all of it; its README says what is what.
export function officeData(): string {
  if (existsSync(folder)) return folder;
  mkdirSync(lab, { recursive: true });
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: lab, stdio: 'inherit' }); };
  git('clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', SOURCE, '.');
  git('sparse-checkout', 'set', '--no-cone', `/${FOLDER}/*`);
  git('checkout', '-q');
  return folder;
}

export const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
