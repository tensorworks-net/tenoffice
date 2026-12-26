// What Word, Excel and PowerPoint do not open, or show wrong, in files that are packages of XML or records, though no specification
// says anything about it. Each rule was found with a file that they refused (test/office/refused).
import { readZip } from '../../src/core/package/zip.ts';
import { cellName, intersection, parseRange, rangeName } from '../../src/sheets/refs.ts';

export interface Problem { readonly rule: string; readonly detail?: string }
type Tell = (rule: string, detail?: string) => void;
type Read = (names: RegExp) => readonly (readonly [name: string, text: string])[];

const attribute = (tag: string, name: string): string | undefined => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];

// ---- all of them ----

function checkCharts(read: Read, tell: Tell): void {
  for (const [name, text] of read(/\/charts\/chart\d+\.xml$/)) for (const [cache] of text.matchAll(/<c:numCache>.*?<\/c:numCache>/gs)) {
    for (const [, value = ''] of cache.matchAll(/<c:v>([^<]*)<\/c:v>/g)) if (Number.isNaN(Number(value))) tell('There are words among the numbers of a chart', `${name}: ${value}`);
  }
}

// Two charts that share their styles or colors, as after a sheet or a slide has been doubled.
function checkChartParts(read: Read, tell: Tell): void {
  const taken = new Set<string>();
  for (const [name, text] of read(/\/charts\/_rels\/[^/]*\.rels$/)) for (const [tag] of text.matchAll(/<Relationship [^>]*\/chart(?:Color)?Style"[^>]*>/g)) {
    const target = attribute(tag, 'Target')!.replace(/^.*\//, '');
    if (taken.has(target)) tell('Two charts have the same styles', `${name}: ${target}`);
    taken.add(target);
  }
  // Nothing says so, but PowerPoint calls the file corrupted.
  const beside = new Map(read(/\/charts\/_rels\/chartEx[^/]*\.rels$/));
  for (const [name] of read(/\/charts\/chartEx[^/]*\.xml$/)) {
    const links = beside.get(name.replace(/([^/]*)$/, '_rels/$1.rels')) ?? '';
    if (!links.includes('/chartStyle"') || !links.includes('/chartColorStyle"')) tell('A chart of the kinds since 2016 has no style or no colors', name);
  }
  for (const [name, text] of read(/\/charts\/chart[^/]*\.xml$/)) for (const [plot] of text.matchAll(/<c:bubbleChart>.*?<\/c:bubbleChart>/gs)) {
    if (plot.replace(/<c:ser>.*<\/c:ser>/s, '').includes('<c:bubble3D ')) tell('A bubble chart says by itself that its bubbles are solid, not its series', name);
  }
}

// A day since 1601, with a time to the second and a zone that is not too far away.
const isDate = (text: string): boolean => /^\d{4}(?:-\d\d(?:-\d\d(?:T(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|\+(?:0\d|1[0-3]):\d\d|-(?:0\d|1[012]):\d\d)?)?)?)?$/.test(text) && text >= '1601';
function checkDates(read: Read, tell: Tell): void {
  for (const [name, text] of read(/^docProps\/(?:core|custom)\.xml$/)) for (const [, , date = ''] of text.matchAll(/<(dcterms:\w+|cp:lastPrinted|vt:filetime)(?: [^>]*)?>([^<]*)</g)) {
    if (!isDate(date)) tell('A date of the properties is none for Office', `${name}: ${date}`);
  }
}

// It is the only part whose type they look at.
function checkPreview(read: Read, tell: Tell): void {
  const [[, links] = ['', '']] = read(/^_rels\/\.rels$/), [[, types] = ['', '']] = read(/^\[Content_Types\]\.xml$/);
  for (const [tag] of links.matchAll(/<Relationship [^>]*\/thumbnail"[^>]*>/g)) {
    const target = attribute(tag, 'Target')!.replace(/^\/?/, '/'), all = [...types.matchAll(/<(?:Default|Override) [^>]*>/g)].map(([one]) => one);
    const type = attribute(all.find((one) => attribute(one, 'PartName') === target) ?? all.find((one) => target.endsWith(`.${attribute(one, 'Extension')}`)) ?? '', 'ContentType');
    if (!/^image\/(?:jpeg|x-emf|x-wmf)$/i.test(type ?? '')) tell('The preview is a picture of a kind that Office does not take for one', type);
  }
}

// ---- Word ----

// A control says by an element what it is for, and what may not be in it then.
const IN_BOXES = ['w:sdt', 'w:tbl', 'w:tr', 'w:drawing', 'w:pict', 'w:object', 'w:footnoteReference', 'w:endnoteReference', 'w:commentReference'];
const IN_TEXT = [...IN_BOXES, 'w:hyperlink', 'w:fldChar', 'w:fldSimple', 'w:ptab', 'w:ruby', 'w:sym', 'w:separator', 'w:continuationSeparator', 'w:annotationRef', 'w:footnoteRef', 'w:endnoteRef', 'm:e', 'm:num'];
const LIMITS: readonly (readonly [kind: RegExp, names: readonly string[]])[] = [
  [/<w:(?:text|dropDownList|comboBox|date)[ />]/, IN_TEXT], [/<w14:checkbox[ />]/, IN_BOXES], [/<w:picture[ />]/, [...IN_TEXT.filter((name) => name !== 'w:drawing'), 'wp:anchor', 'w:t']],
  [/<w:dataBinding /, IN_TEXT],
];
function checkControls(name: string, text: string, tell: Tell): void {
  const open: { readonly limits: readonly string[]; paragraphs: number }[] = [];
  for (const { 0: tag, index } of text.matchAll(/<\/w:sdt>|<[wm]p?:\w+(?=[ />])/g)) {
    const element = tag.slice(1);
    if (tag === '</w:sdt>') { open.pop(); continue; }
    if (open.some(({ limits }) => limits.includes(element))) tell('A control has something in it that is not for its kind', `${name}: ${element}`);
    const inner = open.at(-1);
    if (element === 'w:p' && inner?.limits.length && ++inner.paragraphs > 1) tell('A control for a text of one line has several paragraphs', name);
    if (element === 'w:sdt') { const about = text.slice(index, text.indexOf('<w:sdtContent', index)); open.push({ limits: LIMITS.find(([kind]) => kind.test(about))?.[1] ?? [], paragraphs: 0 }); }
  }
}

function checkDocx(read: Read, tell: Tell): void {
  const addresses = new Set(read(/^word\/[^/]*\.xml$/).flatMap(([, text]) => /xmlns:w15="([^"]*)"/.exec(text)?.[1] ?? []));
  if (addresses.size > 1) tell('The parts have more than one address for w15');
  for (const [name, text] of read(/^word\/[^/]*\.xml$/)) checkControls(name, text, tell);
  const comments = read(/^word\/[^/]*\.xml$/).flatMap(([, text]) => [...text.matchAll(/<w:commentReference [^>]*w:id="([^"]*)"/g)].map(([, id]) => id));
  if (new Set(comments).size < comments.length) tell('Two places refer to the same comment');
  for (const [name, text] of read(/^word\/[^/]*\.xml$/)) for (const [shape] of text.matchAll(/<wps:spPr(?: [^>]*)?(?:\/>|>.*?<\/wps:spPr>)/gs)) {
    if (!/<a:(?:prst|cust)Geom[ >]/.test(shape)) tell('A shape has no outline', name);
    for (const [, number = ''] of shape.matchAll(/ (?:x|y|w|h|wR|hR|stAng|swAng)="(-?\d+)"/g)) if (Number(number) !== (Number(number) | 0)) tell('A number of an outline has more than 32 bits', `${name}: ${number}`);
  }
  for (const [name, text] of read(/^word\/[^/]*\.xml$/)) for (const [, id = ''] of text.matchAll(/<wps:(?:txbx|linkedTxbx)(?: [^>]*?)? id="([^"]*)"/g)) {
    if (!/^\d+$/.test(id) || Number(id) > 0xffff) tell('The text of linked boxes has no number', `${name}: ${id}`);
  }
  for (const [name, text] of read(/^word\/[^/]*\.xml$/)) {
    const boxes = text.matchAll(/<w:txbxContent[ >]|<\/w:txbxContent>/g);
    let depth = /\/(?:footnotes|endnotes|comments)\.xml$/.test(name) ? 1 : 0;
    for (const [tag] of boxes) if ((depth += tag.startsWith('</') ? -1 : 1) > 1) { tell('A shape in a text box, a note or a comment has text of its own', name); break; }
  }
  for (const [name, text] of read(/^word\/[^/]*\.xml$/)) for (const [link] of text.matchAll(/<w:hyperlink(?: [^>]*)?>.*?<\/w:hyperlink>/gs)) {
    let open = 0;
    for (const [, kind] of link.matchAll(/fldCharType="(begin|separate|end)"/g)) {
      if (kind === 'begin') open++;
      else if (!open) tell('A field ends in a link that it does not begin in', name);
      if (kind === 'end') open--;
    }
    if (open > 0) tell('A field begins in a link and ends outside of it', name);
  }
}

// ---- Excel ----

// As Excel writes them. It knows some of them only so.
const EXTENSIONS = ['{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}', '{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}', '{78C0D931-6437-407d-A8EE-F0AAD7539E65}', '{05C60535-1F16-4fd2-B633-F4F36F0B64E0}', '{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}'];
const USUAL = new Map(EXTENSIONS.map((id) => [id.toLowerCase(), id]));

// The parts of a kind that a sheet has.
const partsOf = (links: string, kind: string): string[] => [...links.matchAll(new RegExp(` Target="[^"]*/(${kind}/[^"/]*[.]xml)"`, 'g'))].map(([, name]) => `xl/${name}`);

// What stands in a table's last row and is no formula is text: the label that the column has for it.
function checkTotals(read: Read, tell: Tell): void {
  const tables = new Map(read(/^xl\/tables\/[^/]*\.xml$/).filter(([, text]) => /<(?:\w+:)?table [^>]*totalsRowCount="[1-9]/.test(text)));
  if (!tables.size) return;
  for (const [part, links] of read(/^xl\/worksheets\/_rels\/[^/]*\.rels$/)) for (const name of partsOf(links, 'tables')) {
    const table = tables.get(name), range = parseRange(attribute(/<(?:\w+:)?table [^>]*>/.exec(table ?? '')?.[0] ?? '', 'ref') ?? '');
    if (!table || !range) continue;
    const [[, sheet = ''] = []] = read(/^xl\/worksheets\/[^/]*\.xml$/).filter(([own]) => own === part.replace('_rels/', '').replace(/\.rels$/, ''));
    [...table.matchAll(/<(?:\w+:)?tableColumn [^>]*>/g)].forEach(([column], i) => {
      const label = attribute(column, 'totalsRowLabel'), cell = cellName(range.bottom, range.left + i);
      if (!label) return;
      const [tag = ''] = new RegExp(`<(?:\\w+:)?c r="${cell}"[^>]*>`).exec(sheet) ?? [];
      if (tag && !/ t="(?:s|str|inlineStr)"/.test(tag)) tell('A label in the last row of a table is no text in its cell, and Excel does not open the file', `${name}: ${cell} ${label}`);
    });
  }
}

// Excel does not open a file with a pivot table over a table.
function checkPivotPlaces(read: Read, tell: Tell): void {
  const places = (tag: RegExp, names: readonly string[]): string[] =>
    names.flatMap((name) => read(/^xl\/(?:tables|pivotTables)\/[^/]*\.xml$/).flatMap(([part, text]) => (part === name ? [attribute(tag.exec(text)?.[0] ?? '', 'ref') ?? ''] : [])));
  for (const [part, links] of read(/^xl\/worksheets\/_rels\/[^/]*\.rels$/)) {
    const pivots = places(/<(?:\w+:)?location [^>]*>/, partsOf(links, 'pivotTables')), tables = pivots.length ? places(/<(?:\w+:)?table [^>]*>/, partsOf(links, 'tables')) : [];
    for (const pivot of pivots) for (const table of tables) {
      const one = parseRange(pivot), other = parseRange(table);
      if (one && other && intersection(one, other)) tell('A pivot table is over a table, and Excel does not open the file', `${part}: ${pivot} and ${table}`);
    }
  }
}

function checkTables(read: Read, tell: Tell): void {
  const areas = read(/^xl\/workbook\.xml$/).flatMap(([, text]) => [...text.matchAll(/<definedName ([^>]*)>([^<]*)</g)])
    .map(([, head = '', area = '']) => [attribute(` ${head}`, 'name')!.toLowerCase(), area.replace(/^.*!/, '').replaceAll('$', '')] as const);
  for (const [part, text] of read(/^xl\/tables\/[^/]*\.xml$/)) {
    const [head] = /<(?:\w+:)?table [^>]*>/.exec(text) ?? [''], totals = Number(attribute(head, 'totalsRowCount') ?? 0);
    const own = attribute(head, 'displayName') ?? '';
    if (/^[a-z]+\d+$/i.test(own) && parseRange(own)) tell('A table has the name of a cell', `${part}: ${own}`);
    if (totals && /^(?:0|false)$/.test(attribute(head, 'totalsRowShown') ?? '')) tell('A table has totals and says that it never had any, and Excel does not open the file', part);
    if (attribute(head, 'tableType') !== 'queryTable') continue;
    const [[, links = ''] = []] = read(/^xl\/tables\/_rels\//).filter(([name]) => name === part.replace(/([^/]*)$/, '_rels/$1.rels'));
    const target = /queryTables\/[^"]*/.exec(links)?.[0], [[, query = ''] = []] = target === undefined ? [] : read(/^xl\/queryTables\//).filter(([name]) => name === `xl/${target}`);
    const pairs = (tag: RegExp, id: string, other: string): string[] => [...text.matchAll(tag), ...query.matchAll(tag)].map(([one]) => `${attribute(one, id)} ${attribute(one, other)}`);
    const columns = pairs(/<(?:\w+:)?tableColumn [^>]*>/g, 'id', 'queryTableFieldId'), fields = pairs(/<(?:\w+:)?queryTableField [^>]*>/g, 'tableColumnId', 'id');
    const [, left = '0'] = / unboundColumnsLeft="(\d+)"/.exec(query) ?? [], [, right = '0'] = / unboundColumnsRight="(\d+)"/.exec(query) ?? [], area = parseRange(attribute(head, 'ref') ?? '');
    const name = attribute(/<(?:\w+:)?queryTable [^>]*>/.exec(query)?.[0] ?? '', 'name')?.replaceAll(' ', '_').toLowerCase();
    const wanted = area && rangeName({ top: area.top, bottom: area.bottom - totals, left: area.left + Number(left), right: area.right - Number(right) });
    if (columns.join() !== fields.join()) tell('The columns of a table are not the fields of its query', `${part}: ${columns.join()} and ${fields.join()}`);
    if (!areas.some(([one, own]) => one === name && own === wanted)) tell('No name stands for what a query fills of a table', `${part}: ${name}`);
  }
}

function checkXlsx(read: Read, tell: Tell): void {
  const names = new Set(read(/^xl\/workbook\.xml$/).flatMap(([, text]) => [...text.matchAll(/<definedName [^>]*>/g)].map(([tag]) => attribute(tag, 'name'))));
  for (const [part, text] of read(/^xl\/(?:slicerCaches|timelineCaches)\/[^/]*\.xml$/)) {
    const name = attribute(/<(?:\w+:)?(?:slicer|timeline)CacheDefinition[^>]*>/.exec(text)?.[0] ?? '', 'name');
    if (name !== undefined && !names.has(name)) tell('A slicer has no name in the workbook', `${part}: ${name}`);
    if (/ pivotCacheId="0"/.test(text)) tell('A slicer has the pivot cache 0, and Excel does not open the file', part);
  }
  for (const [part, text] of read(/^xl\/(?:worksheets|tables)\/[^/]*\.xml$/)) {
    const isSorting = part.startsWith('xl/tables/') ? /<sortState [^>]*columnSort="1"/ : /<autoFilter [^>]*[^/>]>(?:(?!<\/autoFilter>)[^]){0,99999}<sortState [^>]*columnSort="1"/;
    if (isSorting.test(text)) tell('A filter or a table sorts columns, and Excel does not open the file', part);
  }
  checkTables(read, tell);
  checkPivotPlaces(read, tell);
  checkTotals(read, tell);
  for (const [part, text] of read(/^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/)) {
    for (const [, head = '', items = ''] of text.matchAll(/<(?:\w+:)?sharedItems( [^>]*[^/>])>([^]*?)<\/(?:\w+:)?sharedItems>/g)) {
      const is = (name: string): boolean => /^(?:1|true)$/.test(attribute(head, name) ?? ''), isNo = (name: string): boolean => /^(?:0|false)$/.test(attribute(head, name) ?? '');
      const has = (item: RegExp): boolean => item.test(items);
      if ((!is('containsBlank') && has(/<(?:\w+:)?m[ />]/)) || (isNo('containsString') && has(/<(?:\w+:)?s /)) || (is('containsInteger') && has(/<(?:\w+:)?n [^>]*v="-?\d*\.\d/)))
        tell('A field of a pivot cache has an item of a kind that it does not tell', `${part}: ${head}`);
    }
  }
  for (const [name, text] of read(/^xl\/(?:worksheets|tables)\/[^/]*\.xml$/)) for (const [sort, first = ''] of text.matchAll(/<(?:\w+:)?sortState ([^>]*)>.*?<\/(?:\w+:)?sortState>/gs)) {
    const area = parseRange(attribute(` ${first}`, 'ref') ?? ''), isAcross = /columnSort="(?:1|true)"/.test(first), asked = new Set<string>();
    for (const [tag] of sort.replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, '').matchAll(/<(?:\w+:)?sortCondition [^>]*>/g)) {
      const by = parseRange(attribute(tag, 'ref') ?? ''), what = tag.replace(/ descending="[^"]*"|^<\S+/g, '');
      if (area && by && (isAcross ? by.top < area.top || by.bottom > area.bottom : by.left < area.left || by.right > area.right)) tell('What a range is sorted by is not in it', `${name}: ${tag}`);
      if (asked.has(what)) tell('A range is sorted twice by the same', `${name}: ${tag}`);
      asked.add(what);
    }
  }
  for (const [name, text] of read(/^xl\/.*\.xml$/)) {
    for (const [, id = ''] of text.matchAll(/ uri="(\{[^"]*\})"/g)) if (id !== (USUAL.get(id.toLowerCase()) ?? id)) tell('An extension has an ID in other letters than those of Excel', `${name}: ${id}`);
    for (const [, formula = ''] of text.matchAll(/<(?:\w+:)?(?:f|formula|formula1|formula2|definedName)(?: [^>]*)?>([^<]*)</g)) {
      if (/#REF!\$?[A-Z]/.test(formula)) tell('A reference to nothing names a cell', `${name}: ${formula}`);
      if (/(?<![\w.\\])[A-Z]{1,3}[1-9]\d*\[/.test(formula)) tell('A table has the name of a cell', `${name}: ${formula}`);
    }
  }
}

// The records of an .xlsb: a number and a length, both in as few bytes as they need.
function* recordsOf(data: Uint8Array): Generator<readonly [type: number, data: Uint8Array]> {
  for (let at = 0; at < data.length;) {
    let type = data[at++]!, size = 0;
    if (type & 0x80) type = (type & 0x7f) | ((data[at++]! & 0x7f) << 7);
    for (let shift = 0; shift < 28; shift += 7) { const byte = data[at++]!; size |= (byte & 0x7f) << shift; if (!(byte & 0x80)) break; }
    yield [type, data.subarray(at, at += size)];
  }
}
const NAME = 39, CACHE = 1077, CACHE_PIVOTS = 1085, CACHE_ITEMS = 1100;
const wide = (data: Uint8Array, at: number): string => new TextDecoder('utf-16le').decode(data.subarray(at + 4, at + 4 + 2 * new DataView(data.buffer, data.byteOffset).getUint32(at, true)));

function checkXlsb(parts: ReturnType<typeof readZip>, read: Read, tell: Tell): void {
  const names = new Set([...recordsOf(parts.get('xl/workbook.bin')!.read())].flatMap(([type, data]) => (type === NAME ? [wide(data, 9)] : [])));
  const caches = read(/^xl\/timelineCaches\/[^/]*\.xml$/).map(([part, text]) => [part, attribute(/<(?:\w+:)?timelineCacheDefinition[^>]*>/.exec(text)?.[0] ?? '', 'name') ?? '']);
  for (const [part, entry] of parts) if (/^xl\/slicerCaches\/[^/]*\.bin$/.test(part)) {
    const records = [...recordsOf(entry.read())], begin = records.find(([type]) => type === CACHE);
    if (begin) caches.push([part, wide(begin[1], 0)]);
    if (records.some(([type, data]) => type === CACHE_ITEMS && !data.subarray(4, 8).some(Boolean))) tell('A slicer has the pivot cache 0, and Excel does not open the file', part);
    if (!records.some(([type]) => type === CACHE_PIVOTS)) tell('A slicer does not say which pivot tables it is for, not even that there are none', part);
  }
  for (const [part, name] of caches) if (!names.has(name!)) tell('A slicer has no name in the workbook', `${part}: ${name}`);
}

function checkOds(read: Read, tell: Tell): void {
  for (const [, text] of read(/^content\.xml$/)) for (const [tag] of text.matchAll(/<table:named-expression [^>]*>/g)) {
    if (!/^\w+:=/.test(attribute(tag, 'table:expression') ?? '')) tell('A name is a text to Excel, for its formula does not say in which notation it is', tag);
  }
  for (const [, text] of read(/^content\.xml$/)) for (const [found, next = ''] of text.matchAll(/number-matrix-columns-spanned="(?:[2-9]|\d\d+)"[^>]*(?:\/>|>.*?<\/table:table-cell>)(<table:table-cell[^>]*>)/gs)) {
    if (!next.includes('office:value-type')) tell('A cell of an array has no value', found.slice(0, 200));
    if (/table:formula/.test(next)) tell('A cell of an array is a formula of its own', found.slice(0, 200));
  }
}

// ---- PowerPoint ----

const WITH_OPTIONS: Readonly<Record<string, string>> = { morph: 'option', conveyor: 'dir', ferris: 'dir', flip: 'dir', gallery: 'dir', switch: 'dir' };

function checkPptx(read: Read, tell: Tell): void {
  for (const [name, text] of read(/^ppt\/(?:slides|slideLayouts|slideMasters|notesSlides)\/[^/]*\.xml$/)) {
    for (const [tag, kind = ''] of text.matchAll(/<p1[45]9?:(\w+)(?: [^>]*)?\/?>/g)) {
      const needed = Object.hasOwn(WITH_OPTIONS, kind) ? WITH_OPTIONS[kind] : undefined;
      if (needed && attribute(tag, needed) === undefined) tell('A transition does not say how it goes', `${name}: ${tag}`);
    }
    if (/<a:fld [^>]*id="\{0{8}-/.test(text)) tell('A field has a number of zeros only', name);
  }
}

function checkOdp(read: Read, tell: Tell): void {
  for (const [, text] of read(/^content\.xml$/)) for (const [style] of text.matchAll(/<style:style [^>]*style:family="table-cell".*?<\/style:style>/gs)) {
    if (/:graphic-properties/.test(style) && !/<style:table-cell-properties [^>]*fo:border-top/.test(style)) tell('A cell does not say in its own properties what it looks like, and PowerPoint asks no others', style.slice(0, 200));
  }
  for (const [name, text] of read(/^(?:content|styles)\.xml$/)) if (/="[^"]*\blog(?:width|height)\b/.test(text)) tell('A formula speaks of logwidth, which only LibreOffice knows', name);
  for (const [, text] of read(/^(?:content|styles)\.xml$/)) {
    for (const [, formula = ''] of text.matchAll(/draw:formula="([^"]*)"/g)) {
      if (/\b(?:width|height)\b/.test(formula)) tell('A formula speaks of the width or the height, which PowerPoint takes for more than the box: right and bottom are that', formula);
      if (/^\(-?[\d.]+\)$/.test(formula)) tell('A formula is nothing but a number in brackets', formula);
    }
    for (const [style] of text.matchAll(/<style:style (?:(?!<\/style:style>).)*?presentation:background-objects-visible(?:(?!<\/style:style>).)*/gs)) {
      if (/ draw:fill="(?!none)/.test(style) && !/parent-style-name="Own_20_background"| presentation:background-visible="false"/.test(style)) tell("A slide has a background and says that its master's is there: PowerPoint shows only that", /style:name="([^"]*)"/.exec(style)?.[1]);
    }
    for (const [, angle] of text.matchAll(/ draw:angle="([\d.]+)deg"/g)) if (Number(angle) && Number(angle) % 45 === 0) tell('An angle that can be right for PowerPoint too, which takes the number for tenths of a degree, is not', angle);
    for (const [path] of text.matchAll(/ draw:enhanced-path="[^"]*"/g)) if (/[ "][GHIJK][ "]/.test(path)) tell('A path has commands that only LibreOffice knows', path);
  }
}

export function strictPackage(data: Uint8Array): Problem[] {
  const parts = readZip(data), found = new Map<string, Problem>(), decoder = new TextDecoder();
  // Each rule once, with the first example.
  const tell: Tell = (rule, detail) => { if (!found.has(rule)) found.set(rule, { rule, ...(detail !== undefined && { detail }) }); };
  const read: Read = (names) => [...parts].flatMap(([name, entry]) => (names.test(name) ? [[name, decoder.decode(entry.read())] as const] : []));
  checkDates(read, tell);
  checkPreview(read, tell);
  checkCharts(read, tell);
  checkChartParts(read, tell);
  if (parts.has('word/document.xml')) checkDocx(read, tell);
  if (parts.has('xl/workbook.xml')) checkXlsx(read, tell);
  if (parts.has('xl/workbook.bin')) checkXlsb(parts, read, tell);
  if (parts.has('ppt/presentation.xml')) checkPptx(read, tell);
  if (parts.has('content.xml')) { checkOds(read, tell); checkOdp(read, tell); }
  return [...found.values()];
}
