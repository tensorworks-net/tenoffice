// What of the XML of PowerPoint files is no longer there when they were read and written: `./dev node test/pptx-losses.corpus.ts
// [part of a path] [--every 10] [--parts slides]`. test/pptx.corpus.ts compares what was read, and so cannot see what the
// readers never looked at. This counts the elements (by their parents) and attributes of the original and of ours, and
// lists those that became fewer: in how many files, how many, and where. Not every one is a loss: some say what is so anyway.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { chooseAlternates, Package } from '../src/core/package/opc.ts';
import { child, elements, type XmlElement } from '../src/core/package/xml.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, parts }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, parts: { type: 'string', default: '' } } });
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted)).filter((_, i) => i % Number(every) === 0);

type Counts = Map<string, number>;
const NEWER = new Set(['p14', 'p15', 'p16', 'a14', 'a16', 'p159', 'v']);

// What the last program thought of the spelling, and what is so without being said.
const IDLE = new Set(['a:rPr@dirty', 'a:rPr@err', 'a:rPr@smtClean', 'a:endParaRPr@dirty', 'a:endParaRPr@err', 'a:endParaRPr@smtClean', 'a:defRPr@dirty', 'a:defRPr@err', 'a:defRPr@smtClean',
  'a:pPr@lvl=0', 'a:pPr@marL=0', 'a:pPr@indent=0', 'a:gradFill@rotWithShape=1', 'a:blipFill@dpi=0', 'p:blipFill@dpi=0', 'p:ph@hasCustomPrompt=0',
  'p:hf@dt=1', 'p:hf@ftr=1', 'p:hf@hdr=1', 'p:hf@sldNum=1', 'p:sld@show=1', 'p:sld@showMasterSp=1', 'p:sldLayout@showMasterSp=1', 'p:cNvPr@hidden=0', 'p:bgPr@shadeToTitle=0', 'p:grpSpPr@bwMode=auto',
  'a:xfrm@rot=0', 'a:xfrm@flipH=0', 'a:xfrm@flipV=0', 'a:bodyPr@fromWordArt=0', 'p:ph@type=obj', 'p:ph@size=full', 'a:srcRect@l=0', 'a:srcRect@t=0', 'a:srcRect@r=0', 'a:srcRect@b=0', 'a:tileRect@l=0', 'a:tileRect@t=0', 'a:tileRect@r=0', 'a:tileRect@b=0',
  'a:path@fill=norm', 'a:path@stroke=1', 'a:path@extrusionOk=1', 'a:tblPr@firstRow=0', 'a:tblPr@firstCol=0', 'a:tblPr@lastRow=0', 'a:tblPr@lastCol=0', 'a:tblPr@bandRow=0', 'a:tblPr@bandCol=0']);
const NO_LONGER = new Set(['smtId', 'spid']); // ids of Office 2003 and of VML drawings
const saysSomething = ({ name }: XmlElement, attribute: string, value: string): boolean =>
  value !== '' && !/^(xmlns|mc:)/.test(attribute) && !NO_LONGER.has(attribute) && !IDLE.has(`${name}@${attribute}`) && !IDLE.has(`${name}@${attribute}=${value}`);
const EMPTY = new Set(['a:pPr', 'a:rPr', 'a:endParaRPr', 'a:defRPr', 'a:objectDefaults', 'a:extraClrSchemeLst', 'a:srcRect', 'a:tileRect', 'a:lstStyle', 'p:extLst', 'p:ext', 'p15:sldGuideLst', 'a:ln',
  'a:lvl1pPr', 'a:lvl2pPr', 'a:lvl3pPr', 'a:lvl4pPr', 'a:lvl5pPr', 'a:lvl6pPr', 'a:lvl7pPr', 'a:lvl8pPr', 'a:lvl9pPr', 'a:custClrLst', 'a:extLst', 'a:spLocks', 'a:picLocks', 'a:cxnSpLocks', 'a:grpSpLocks',
  'a:graphicFrameLocks', 'p15:notesGuideLst', 'a:uLnTx', 'a:uFillTx', 'a:tcTxStyle']);
const UNREAD = new Set(['a:fld > a:pPr']); // PowerPoint writes a copy of the paragraph's there and goes by the paragraph

// The element without all that, and with one run for neighbors that look the same.
function plain(element: XmlElement): XmlElement {
  const attributes = Object.fromEntries(Object.entries(element.attributes).filter(([name, value]) => saysSomething(element, name, value)));
  const children: XmlElement[] = [];
  let last = '';
  for (const node of elements(element)) {
    if (UNREAD.has(`${element.name} > ${node.name}`)) continue;
    const inner = plain(node);
    if (EMPTY.has(inner.name) && !inner.children.length && !Object.keys(inner.attributes).filter((name) => name !== 'uri').length) continue;
    if (inner.name === 'a:r' && !child(inner, 'a:t')?.children.length) continue;
    const look = inner.name === 'a:r' ? `${JSON.stringify(child(inner, 'a:rPr'))}.` : '';
    if (!look || look !== last) children.push(inner);
    last = look;
  }
  return { name: element.name, attributes, children };
}

function count(file: Package): Counts {
  const counts: Counts = new Map(), add = (key: string): void => { counts.set(key, (counts.get(key) ?? 0) + 1); };
  const visit = (element: XmlElement, part: string): void => {
    for (const name of Object.keys(element.attributes)) add(`${part} ${element.name}@${name}`);
    for (const node of elements(element)) {
      add(`${part} ${element.name} > ${node.name}`);
      visit(node, part);
    }
  };
  // Only the parts that something leads to.
  const reached = new Set(['/']);
  for (const source of reached) for (const { target, external } of file.relationships(source)) if (!external) reached.add(target);
  for (const name of reached) {
    const kind = /^\/ppt\/(?:(\w+)\/)?([a-zA-Z]+)[^/]*\.xml$/.exec(name);
    if (!kind || !name.includes(parts)) continue;
    const root = file.xml(name);
    if (root) visit(plain(chooseAlternates(root, NEWER)), kind[1] ?? kind[2]!);
  }
  return counts;
}

const lost = new Map<string, { files: number; times: number; example: string }>();
let files = 0;
for (const { path, format } of documents) {
  await new Promise(setImmediate);
  const { read, write } = formats[format as keyof typeof formats], data = readFileSync(join(LAB, 'corpus', path));
  try {
    const before = count(Package.read(data)), after = count(Package.read(await write!(await read!(data))));
    files++;
    for (const [key, times] of before) {
      const fewer = times - (after.get(key) ?? 0);
      if (fewer <= 0) continue;
      const known = lost.get(key) ?? { files: 0, times: 0, example: path };
      lost.set(key, { ...known, files: known.files + 1, times: known.times + fewer });
    }
  } catch (error) {
    if (!(error instanceof DocumentError)) console.log(`${path}: ${error}`);
  }
}
console.log(`${files} files`);
for (const [key, { files, times, example }] of [...lost].sort((a, b) => b[1].files - a[1].files)) console.log(`${files} files, ${times} × ${key}\n    ${example}`);
