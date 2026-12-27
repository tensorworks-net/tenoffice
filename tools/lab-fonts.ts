// The lab's fonts as `Fonts`, with the same replacements for missing families that LibreOffice was given there, so that
// a text is as wide here as in the references.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type FaceSource, type FileFonts, fileFonts, type FileFontsOptions, readFonts } from '../src/core/fonts/files/index.ts';
import type { FontIndex } from './reference/fonts.ts';
import { substitutesOf } from './substitutes.ts';

export const index: FontIndex = JSON.parse(readFileSync(join(import.meta.dirname, 'reference/fonts.json'), 'utf8'));
export const root = index.root.replace(/^~/, homedir());
export const hasLabFonts = existsSync(root); // not where there is only the repository

const sources = Object.entries(index.families).flatMap(([family, { faces }]) =>
  faces.map(({ file, index: at, weight, style, stretch, names = [] }): FaceSource => (
  { families: [family, ...names], weight, stretch, italic: style !== 'normal',
    load: () => readFonts(readFileSync(join(root, file)))[at]! })));

// Measures of Microsoft's fonts are off, for LibreOffice does not have them either, and lines are as high as there. Arabic
// letters that a font lacks come from DejaVu Sans there, though others are nearer to those of Office.
export const labFonts = ({ only = () => true, ...options }: FileFontsOptions & { only?(face: FaceSource): boolean } = {}): FileFonts =>
  fileFonts(sources.filter(only), { likeOffice: false, lineMeasures: 'hhea', substitutes: substitutesOf(index), fallbacks: (code) => (code >= 0x600 && code < 0x780 ? ['DejaVu Sans'] : []), ...options });

// For the Office 2021 PDF references, use the families on that Windows machine, plus their lab
// substitutes. Otherwise a Linux-only font named in a document can hide Word's own substitution.
// Measured with System.Drawing.Text.InstalledFontCollection, matching family names and the
// destinations of their aliases in reference/fonts.json. Keep Noto and IPA for script fallback.
const windows = new Set([
  'Agdasima', 'Alef', 'Amiri', 'Amiri Quran', 'Anton', 'Bacasime Antique', 'Belanosima', 'C059',
  'Caladea', 'Caprasimo', 'Carlito', 'Comic Neue', 'Comic Relief', 'David CLM', 'David Libre',
  'DejaVu Math TeX Gyre', 'DejaVu Sans', 'DejaVu Sans Mono', 'EB Garamond', 'Fira Sans', 'Frank Ruehl CLM',
  'Frank Ruhl Hofshi', 'Gelasio', 'Inconsolata', 'Lato', 'Liberation Mono', 'Liberation Sans',
  'Liberation Sans Narrow', 'Liberation Serif', 'Libre Franklin', 'Linux Biolinum G', 'Linux Libertine Display G',
  'Linux Libertine G', 'Lugrasimo', 'Lumanosimo', 'Lunasima', 'Miriam CLM', 'Miriam Libre', 'Miriam Mono CLM',
  'Nachlieli CLM', 'OpenSymbol', 'P052', 'Reem Kufi', 'Roboto', 'Rubik', 'STIX Two Math', 'Scheherazade',
  'Selawik', 'Source Code Pro', 'Tahoma', 'URW Bookman', 'URW Gothic', 'Z003',
]);
export const officeFonts = (): FileFonts => labFonts({
  only: ({ families: [family] }) => !!family && (windows.has(family) || /^(?:Noto |IPA)/.test(family)),
  likeOffice: true, lineMeasures: 'windows', fallbacks: [],
});
