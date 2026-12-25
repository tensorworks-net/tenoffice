/**
 * Collects the lab's fonts, writes the fontconfig file that makes LibreOffice and Chromium use exactly these, and
 * writes the same mapping as fonts.json for our own renderer.
 *
 *   node fonts.ts                 # fetch, config, index, check
 *   node fonts.ts index           # one step
 */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LAB, fetchSources, run, sha256 } from '../corpus/source.ts';
import type { Source } from '../corpus/source.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface AliasTable {
  metric: Record<string, string>;
  similar: Record<string, string>;
  symbol: Record<string, string>;
  generic: Record<string, string[]>;
  language: Record<string, Record<string, string>>;
  default: string;
}

export interface Face {
  /** Relative to the fonts directory. */
  file: string;
  /** Which font of a collection (.ttc). */
  index: number;
  /** CSS weight, 100 to 950. */
  weight: number;
  style: 'normal' | 'italic' | 'oblique';
  /** CSS stretch in percent. */
  stretch: number;
  postscript: string;
  /** Other names the face goes by, e.g. "Lato Medium". */
  names?: string[];
  version: string;
  size: number;
  sha256: string;
}

export interface Alias {
  family: string;
  /** Set when the replacement is one weight or width of a larger family. */
  weight?: number;
  stretch?: number;
  kind: 'metric' | 'similar' | 'symbol';
}

export interface FontIndex {
  /** Where the files are on the lab machine. */
  root: string;
  /** Family to faces. */
  families: Record<string, { source: string; license: string; faces: Face[] }>;
  /** A family documents ask for, and what stands in for it. Look names up without regard to case. */
  aliases: Record<string, Alias>;
  generic: Record<string, string[]>;
  language: Record<string, Record<string, string>>;
  default: string;
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const home = (path: string) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);

export interface ConfigOptions {
  fonts: string;
  cache: string;
  aliases: AliasTable;
  /** A complete configuration that sees only these fonts, or an addition to the machine's own. */
  complete: boolean;
}

/** A fontconfig file with the lab's fonts and aliases. */
export function fontconfig({ fonts, cache, aliases, complete }: ConfigOptions): string {
  const family = (name: string) => `<family>${escapeXml(name)}</family>`;
  const alias = (name: string, others: string[], how: string, binding = '') =>
    `\t<alias${binding}>${family(name)}<${how}>${others.map(family).join('')}</${how}></alias>`;
  const lines = ['<?xml version="1.0"?>', '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">', '<fontconfig>'];
  lines.push(`\t<dir>${escapeXml(fonts)}</dir>`);
  if (complete) lines.push(`\t<cachedir>${escapeXml(cache)}</cachedir>`);

  for (const table of [aliases.metric, aliases.similar, aliases.symbol]) {
    for (const [name, other] of Object.entries(table)) {
      if (name !== other) lines.push(alias(name, [other], 'accept', ' binding="same"'));
    }
  }
  if (complete) {
    // A family nobody knows and without a generic one is set in the default family.
    const known = ['sans-serif', 'serif', 'monospace'].map(
      (name) => `<test qual="all" name="family" compare="not_eq"><string>${name}</string></test>`,
    );
    lines.push(
      `\t<match target="pattern">${known.join('')}<edit name="family" mode="append_last"><string>sans-serif</string></edit></match>`,
    );
    for (const [language, families] of Object.entries(aliases.language)) {
      for (const [generic, name] of Object.entries(families)) {
        lines.push(
          `\t<match target="pattern"><test name="lang" compare="contains"><string>${language}</string></test>` +
            `<test qual="any" name="family"><string>${generic}</string></test>` +
            `<edit name="family" mode="prepend" binding="same"><string>${escapeXml(name)}</string></edit></match>`,
        );
      }
    }
    for (const [generic, families] of Object.entries(aliases.generic)) lines.push(alias(generic, families, 'prefer'));
    // Rendering that does not depend on a screen.
    const settings = {
      antialias: '<bool>true</bool>',
      hinting: '<bool>false</bool>',
      hintstyle: '<const>hintnone</const>',
      rgba: '<const>none</const>',
    };
    for (const target of ['pattern', 'font']) {
      const edits = Object.entries(settings).map(([name, value]) => `<edit name="${name}" mode="assign">${value}</edit>`);
      lines.push(`\t<match target="${target}">${edits.join('')}</match>`);
    }
  }
  lines.push('</fontconfig>', '');
  return lines.join('\n');
}

/** fontconfig's weights and CSS's. */
const WEIGHTS: [number, number][] = [
  [0, 100],
  [40, 200],
  [50, 300],
  [55, 350],
  [75, 380],
  [80, 400],
  [100, 500],
  [180, 600],
  [200, 700],
  [205, 800],
  [210, 900],
  [215, 950],
];

/** CSS weight for a fontconfig weight, between two known ones in proportion. */
export function cssWeight(weight: number): number {
  let [low, lowCss] = [0, 100];
  for (const [high, highCss] of WEIGHTS) {
    if (weight <= high) return high === low ? highCss : Math.round(lowCss + ((weight - low) / (high - low)) * (highCss - lowCss));
    [low, lowCss] = [high, highCss];
  }
  return lowCss;
}

const FIELDS = ['file', 'index', 'family', 'weight', 'slant', 'width', 'postscriptname', 'fontversion', 'variable', 'fullname'];

/** Reads every face below the fonts directory. */
export async function indexFonts(fonts: string, sources: Source[], aliases: AliasTable): Promise<FontIndex> {
  const format = `${FIELDS.map((field) => `%{${field}}`).join('\\t')}\\n`;
  const { stdout } = await run('fc-scan', ['--format', format, fonts]);
  const licenses = new Map(sources.map((source) => [source.name, source.license]));
  const families: FontIndex['families'] = {};
  const files = new Map<string, { size: number; sha256: string }>();

  for (const line of stdout.split('\n').sort()) {
    if (!line) continue;
    const [file = '', index, family = '', weight, slant, width, postscript = '', version, variable] = line.split('\t');
    // Named instances of a variable font repeat its one file.
    if (Number(index) >> 16 || variable === 'True') continue;
    if (!files.has(file)) files.set(file, { size: (await stat(file)).size, sha256: await sha256(file) });
    const [name = '', ...names] = family.split(',');
    const path = relative(fonts, file);
    const [source = ''] = path.split('/');
    families[name] ??= { source, license: licenses.get(source) ?? '', faces: [] };
    families[name].faces.push({
      file: path,
      index: Number(index),
      weight: cssWeight(Number(weight)),
      style: slant === '0' ? 'normal' : slant === '110' ? 'oblique' : 'italic',
      stretch: Number(width),
      postscript,
      ...(names.length ? { names: [...new Set(names)] } : {}),
      version: (Number(version) / 65536).toFixed(3),
      ...files.get(file)!,
    });
  }
  // "Selawik Light" is a face of Selawik: name the family and the weight, which is what a lookup needs.
  const resolve = (name: string): Omit<Alias, 'kind'> => {
    if (families[name]) return { family: name };
    for (const [family, { faces }] of Object.entries(families)) {
      const face = faces.find((face) => face.names?.includes(name));
      if (face) return { family, weight: face.weight, ...(face.stretch !== 100 ? { stretch: face.stretch } : {}) };
    }
    return { family: name };
  };
  const table: FontIndex['aliases'] = {};
  for (const kind of ['metric', 'similar', 'symbol'] as const) {
    for (const [name, family] of Object.entries(aliases[kind])) if (name !== family) table[name] = { ...resolve(family), kind };
  }
  const sorted = Object.fromEntries(Object.entries(families).sort(([a], [b]) => a.localeCompare(b, 'en')));
  return {
    root: home(fonts),
    families: sorted,
    aliases: table,
    generic: aliases.generic,
    language: aliases.language,
    default: aliases.default,
  };
}

/** Problems with the mapping: a replacement nobody has, or one fontconfig resolves differently. */
export async function checkFonts(index: FontIndex, config: string): Promise<string[]> {
  const problems: string[] = [];
  const known = new Set<string>();
  for (const [family, { faces }] of Object.entries(index.families)) {
    known.add(family);
    for (const face of faces) for (const name of face.names ?? []) known.add(name);
  }
  const wanted = new Set([
    ...Object.values(index.generic).flat(),
    ...Object.values(index.language).flatMap((families) => Object.values(families)),
    index.default,
  ]);
  for (const family of wanted) if (!known.has(family)) problems.push(`no such family: ${family}`);
  for (const [name, { family }] of Object.entries(index.aliases)) {
    if (!known.has(family)) problems.push(`no such family: ${family} (for ${name})`);
    const { stdout } = await run('fc-match', ['--format', '%{family}', name.replace(/[-:,]/g, '\\$&')], {
      env: { FONTCONFIG_FILE: config },
    });
    if (!stdout.split(',').includes(family)) problems.push(`${name}: fontconfig gives ${stdout}, not ${family}`);
  }
  return problems;
}

export interface FontPaths {
  fonts: string;
  sources: string;
  aliases: string;
  /** The mapping for our renderer. */
  output: string;
  /** Complete configuration, for FONTCONFIG_FILE. */
  config: string;
  /** Addition to the user's own configuration, for programs started without FONTCONFIG_FILE. */
  userConfig: string;
}

export const fontPaths = (lab = LAB): FontPaths => ({
  fonts: join(lab, 'fonts'),
  sources: join(HERE, 'fonts.sources.json'),
  aliases: join(HERE, 'fonts.aliases.json'),
  output: join(HERE, 'fonts.json'),
  config: join(lab, 'fonts.conf'),
  userConfig: join(homedir(), '.config/fontconfig/conf.d/50-tenoffice.conf'),
});

/** Writes through a temporary name, so that a reader never sees half a file. */
async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.part`, text);
  await rename(`${path}.part`, path);
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const steps = positionals.length ? positionals : ['fetch', 'config', 'index', 'check'];
  const paths = fontPaths();
  const { sources } = JSON.parse(await readFile(paths.sources, 'utf8')) as { sources: Source[] };
  const aliases = JSON.parse(await readFile(paths.aliases, 'utf8')) as AliasTable;
  for (const step of steps) {
    if (step === 'fetch') {
      const { failed } = await fetchSources(sources, { target: paths.fonts, log: console.log });
      if (failed.length) throw new Error(`not fetched: ${failed.map(({ source }) => source).join(', ')}`);
    } else if (step === 'config') {
      const options = { fonts: paths.fonts, cache: join(LAB, 'cache/fontconfig'), aliases };
      await write(paths.config, fontconfig({ ...options, complete: true }));
      await write(paths.userConfig, fontconfig({ ...options, complete: false }));
      await run('fc-cache', ['-f'], { env: { FONTCONFIG_FILE: paths.config } });
      await run('fc-cache', []);
    } else if (step === 'index') {
      const index = await indexFonts(paths.fonts, sources, aliases);
      await write(paths.output, `${JSON.stringify(index, null, '\t')}\n`);
      console.log(
        `${Object.keys(index.families).length} families, ${Object.keys(index.aliases).length} aliases: ${paths.output}`,
      );
    } else if (step === 'check') {
      const problems = await checkFonts(JSON.parse(await readFile(paths.output, 'utf8')), paths.config);
      for (const problem of problems) console.log(problem);
      console.log(problems.length ? `${problems.length} problems` : 'every alias resolves to its replacement');
    } else throw new Error(`unknown step ${step}: fetch, config, index, check`);
  }
}

if (import.meta.main) await main();
