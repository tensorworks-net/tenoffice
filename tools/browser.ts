// Chromium on the lab machine, seeing the lab's fonts and no others.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium } from 'playwright';

export const openBrowser = (): Promise<Browser> =>
  chromium.launch({ env: { ...process.env, FONTCONFIG_FILE: join(homedir(), 'tenoffice/fonts.conf') }, args: ['--font-render-hinting=none'] });
