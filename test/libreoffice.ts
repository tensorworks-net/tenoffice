// Has LibreOffice lay out small documents made for the purpose, and says where every letter went. For finding out how
// it does something, and for test/text.corpus.ts, which compares our own layout with it. Needs the lab server.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { elements, escapeText, parseXml } from '../src/core/package/xml.ts';
import { writeZip } from '../src/core/package/zip.ts';

const LAB = join(homedir(), 'tenoffice');
const SOFFICE = '/opt/libreoffice26.8/program/soffice';

export interface Letter {
  readonly text: string;
  readonly x: number;
  readonly y: number;                      // of the baseline, from the top of the page
  readonly right: number;
  readonly font: string;
  readonly size: number;
}
export interface LetterLine {
  readonly page: number;
  readonly text: string;
  readonly letters: readonly Letter[];
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  P = 'http://schemas.openxmlformats.org/package/2006';
const encode = (text: string) => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${text}`);

export interface DocxOptions {
  readonly compatibilityMode?: number;     // 15: Word 2013 and later
  readonly settings?: string;              // XML for w:settings
  readonly compat?: string;                // XML for w:compat
  readonly section?: string;               // XML for w:sectPr
  readonly font?: string;
  readonly size?: number;                  // half points
}

// A document with this body, on A4 with margins of an inch.
export function docx(body: string,
  { compatibilityMode = 15, settings = '', compat = '', section, font = 'Liberation Mono',
  size = 20 }: DocxOptions = {}): Uint8Array<ArrayBuffer> {
  const files: Readonly<Record<string, string>> = {
    '[Content_Types].xml': `<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/settings" Target="settings.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'word/settings.xml': `<w:settings ${W}>${settings}<w:compat>${compat}<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${compatibilityMode}"/></w:compat></w:settings>`,
    'word/styles.xml': `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="en-US" w:eastAsia="ja-JP" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
    'word/document.xml': `<w:document ${W}><w:body>${body}<w:sectPr>${section ?? '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>'}</w:sectPr></w:body></w:document>`,
  };
  return writeZip(Object.entries(files).map(([name, text]) => ({ name, data: encode(text) })));
}

export const run = (text: string, props = ''): string =>
  `<w:r><w:rPr>${props}</w:rPr>${text.split(/([\t\v])/).map((part) => (part === '\t' ? '<w:tab/>' : part === '\v' ? '<w:br/>' : part && `<w:t xml:space="preserve">${escapeText(part)}</w:t>`)).join('')}</w:r>`;
export const para = (runs: string, props = ''): string => `<w:p><w:pPr>${props}</w:pPr>${runs}</w:p>`;

const PROFILE = '<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"/>';

// Converts a file and reads the letters of its pages, in the order they are drawn, a line for each baseline.
export function letters(data: Uint8Array, extension = 'docx'): LetterLine[] {
  const base = join(LAB, 'tmp/text');
  mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, 'run-'));
  try {
    const file = join(directory, `in.${extension}`), profile = join(directory, 'profile');
    writeFileSync(file, data);
    mkdirSync(join(profile, 'user'), { recursive: true });
    writeFileSync(join(profile, 'user/registrymodifications.xcu'), PROFILE);
    const env = { ...process.env, FONTCONFIG_FILE: join(LAB, 'fonts.conf'), TMPDIR: directory, HOME: directory,
      SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'C.UTF-8' };
    execFileSync(SOFFICE, [`-env:UserInstallation=file://${profile}`, '--headless', '--norestore', '--convert-to', 'pdf',
      '--outdir', directory, file], { env, timeout: 400_000, stdio: 'pipe' });
    const output = execFileSync('mutool',
      ['draw', '-q', '-F', 'stext', '-O', 'preserve-whitespace,preserve-ligatures', join(directory, 'in.pdf')],
      { maxBuffer: 1 << 29 });
    if (process.env.KEEP) writeFileSync(join(base, 'last.pdf'), readFileSync(join(directory, 'in.pdf')));
    return readStructuredText(output);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function readStructuredText(source: Uint8Array): LetterLine[] {
  const lines: LetterLine[] = [];
  let page = 0;
  for (const element of elements(parseXml(source), 'page')) {
    for (const block of elements(element, 'block')) {
      for (const line of elements(block, 'line')) {
        const found: Letter[] = [];
        for (const font of elements(line, 'font')) {
          for (const { attributes } of elements(font, 'char')) {
            const quad = attributes.quad!.split(' ').map(Number), last = found.at(-1);
            // the rest of a ligature
            if (last && quad[2]! - quad[0]! < 0.01
              && attributes.c!.trim()) { found[found.length - 1] = { ...last, text: last.text + attributes.c! }; continue; }
            found.push({ text: attributes.c!, x: Number(attributes.x), y: Number(attributes.y), right: quad[2]!,
              font: font.attributes.name!, size: Number(font.attributes.size) });
          }
        }
        lines.push({ page, text: found.map(({ text }) => text).join(''), letters: found });
      }
    }
    page++;
  }
  return lines;
}
