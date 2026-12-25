// Browsers on the lab machine, seeing the lab's fonts and no others.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium, firefox, type Page, webkit } from 'playwright';
import type { Pixels } from './compare/pictures.ts';

const BROWSERS = { chromium, firefox, webkit };
export type BrowserName = keyof typeof BROWSERS;
export const isBrowser = (name: string): name is BrowserName => Object.hasOwn(BROWSERS, name);

export const openBrowser = (name: BrowserName = 'chromium'): Promise<Browser> =>
  BROWSERS[name].launch({ env: { ...process.env, FONTCONFIG_FILE: join(homedir(), 'tenoffice/fonts.conf') }, args: name === 'chromium' ? ['--font-render-hinting=none'] : [] });

// What is on the first canvas of a page, as on white paper.
export async function pixelsOf(tab: Page): Promise<Pixels> {
  const { width, height, data } = await tab.evaluate(() => {
    const { width, height } = document.querySelector('canvas')!, paper = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!;
    paper.fillStyle = '#fff';
    paper.fillRect(0, 0, width, height);
    paper.drawImage(document.querySelector('canvas')!, 0, 0);
    const { data } = paper.getImageData(0, 0, width, height);
    let text = '';                         // a list of millions of numbers takes long to get out of Firefox
    for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
    return { width, height, data: btoa(text) };
  });
  return { width, height, data: new Uint8ClampedArray(Buffer.from(data, 'base64')) };
}
