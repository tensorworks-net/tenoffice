// Whether a PowerPoint file is as [MS-PPT] demands, for want of PowerPoint: what it would refuse, LibreOffice and our own
// reader often forgive. It shares no code with the library's reader but what takes the streams out of the file. What
// PowerPoint's own files do not keep to is not asked for here; test/ppt-strict.corpus.ts finds out.
import { inflateSync } from 'node:zlib';
import { readCfb, readStream } from '../../src/core/package/cfb.ts';
import { readZip } from '../../src/core/package/zip.ts';
import { ART, artRecords, checkDrawing, checkGroup, options, type ArtGroup, type ArtRecord, type ArtShape, type Tell } from './art.ts';
import { checkMasterStyle, checkText, type Texts, type Weights } from './ppt-text.ts';
import { i32, u16, u32 } from './values.ts';

export interface Problem { readonly rule: string; readonly detail?: string }
export const PPT = {
  document: 1000, documentAtom: 1001, end: 1002, slide: 1006, slideAtom: 1007, notes: 1008, notesAtom: 1009, environment: 1010, persist: 1011, master: 1016, objects: 1033, objectsAtom: 1034, drawingGroup: 1035,
  drawing: 1036, list: 2000, sounds: 2020, sound: 2022, scheme: 2032, fonts: 2005, objectRef: 3009, placeholder: 3011, font: 4023, string: 4026, oleObject: 4035, handout: 4041, slides: 4080, link: 4051, action: 4083,
  footerDefaults: 1060, comment: 12000, media: 4100, oleData: 4113, userEdit: 4085, currentUser: 4086, tag: 5002, tagData: 5003, macros: 1023, visualShape: 11003, madeOf: 1058, tableStyles: 1064, layout: 1054, places: 6002, masterStyle: 4003,
} as const;
// Rules of [MS-ODRAW] that PowerPoint does not keep to in about every fourth file.
const NOT_POWERPOINTS = new Set(['The number of a shape is in the cluster of another drawing']);
const OTHER = 4;
const LIKE: Readonly<Record<number, number>> = { 5: 1, 6: 0, 7: 1, 8: 1 }; // kinds of text that look like another one but for what they say
const HEAD = 8, SLIDES = 0, MASTERS = 1, NOTES = 2, FIRST_SLIDE = 256, LAST_SLIDE = 0x7fffffff;

export function strictFile(data: Uint8Array): Problem[] {
  const file = readCfb(data), found = new Map<string, Problem>();
  // Each rule once, with the first example.
  const tell: Tell = (rule, detail) => { if (!found.has(rule) && !NOT_POWERPOINTS.has(rule)) found.set(rule, { rule, ...(detail !== undefined && { detail: String(detail) }) }); };
  const user = readStream(file, 'Current User'), main = readStream(file, 'PowerPoint Document');
  if (!user || !main) tell('A stream is missing', user ? 'PowerPoint Document' : 'Current User');
  else checkFile(user, main, readStream(file, 'Pictures'), tell);
  return [...found.values()];
}

const children = (record: ArtRecord | undefined, type: number, instance?: number): readonly ArtRecord[] =>
  (record?.children ?? []).filter((one) => one.type === type && (instance === undefined || one.instance === instance));
const child = (record: ArtRecord | undefined, type: number, instance?: number): ArtRecord | undefined => children(record, type, instance)[0];

// ---- the parts and where they are ----

const LEAVES = new Set<number>([PPT.tableStyles]), PROGRAM_TAGS = 5000;
const PARTS = new Set<number>([PPT.document, PPT.slide, PPT.notes, PPT.master, PPT.handout, PPT.oleData]);

function checkFile(user: Uint8Array, main: Uint8Array, pictures: Uint8Array | undefined, tell: Tell): void {
  const name = u16(user, 20), edit = u32(user, 16);
  if (u16(user, 2) !== PPT.currentUser || u32(user, 8) !== 20 || u32(user, 12) !== 0xe391c05f) tell('The stream of the current user has another beginning', u32(user, 12).toString(16));
  if (u16(user, 22) !== 0x3f4 || user[24] !== 3 || user[25] !== 0) tell('The file says that it is of another version', `${u16(user, 22)} ${user[24]} ${user[25]}`);
  if (name > 255 || user.length < 28 + name + 4) tell('The name of the current user is longer than its stream', name);
  const places = new Map<number, number>(), before = new Set<number>();
  let seed = 0, document = 0;
  for (let at = edit; at !== 0 || !before.size; at = u32(main, at + HEAD + 8)) {
    if (u16(main, at + 2) !== PPT.userEdit) { tell('Where the last changes are said to be is something else', `${u16(main, at + 2)} at ${at}`); return; }
    const table = u32(main, at + HEAD + 12);
    if (before.has(at) || (before.size && at > Math.min(...before))) { tell('Earlier changes stand behind later ones', at); break; }
    if (!before.size) [document, seed] = [u32(main, at + HEAD + 16), u32(main, at + HEAD + 20)];
    before.add(at);
    if (u16(main, table + 2) !== PPT.places || table > at) { tell('Where the list of parts is said to be is something else', table); return; }
    for (let i = table + HEAD, end = i + u32(main, table + 4); i < end;) {
      const head = u32(main, i), id = head & 0xfffff, count = head >>> 20;
      if (!count || i + 4 + count * 4 > end) { tell('The list of parts has another length than what is in it', table); break; }
      for (let k = 0; k < count; k++) if (!places.has(id + k)) places.set(id + k, u32(main, i + 4 + k * 4));
      i += 4 + count * 4;
    }
  }
  if (document !== 1) tell('The document has another number than 1', document);
  if (Math.max(...places.keys()) > seed) tell('A part has a number higher than the highest', `${Math.max(...places.keys())} of ${seed}`);
  const parts = new Map<number, ArtRecord>();
  for (const [id, at] of places) {
    const type = u16(main, at + 2);
    if (!PARTS.has(type) && type !== PPT.macros) { tell('What the list of parts names is no part', `${type}, number ${id}`); continue; }
    const [part] = artRecords(main.subarray(at, at + HEAD + u32(main, at + 4)), tell, `part ${id}`, LEAVES);
    if (part) parts.set(id, part);
    if (part) checkAdded(part, tell);
    if (part?.type === PPT.oleData && part.instance === 1) checkPacked(part, tell);
  }
  if (parts.get(document)?.type !== PPT.document) { tell('There is no document'); return; }
  new Checker(parts, parts.get(document)!, pictures, tell).check();
}

// It calls a file corrupted in which an embedded object is packed with a wrong checksum.
function checkPacked({ data }: ArtRecord, tell: Tell): void {
  try {
    const { length } = inflateSync(data.subarray(4));
    if (length !== u32(data)) tell('An embedded object has another length than it says', `${length} for ${u32(data)}`);
  } catch (error) { tell('An embedded object cannot be unpacked', String(error)); }
}

// PowerPoint calls a file corrupted in which what later versions added to a record is in two containers.
function checkAdded(record: ArtRecord, tell: Tell): void {
  if (children(record, PROGRAM_TAGS).length > 1) tell('What later versions added is in more than one container', record.type);
  for (const one of record.children) checkAdded(one, tell);
}

// ---- the DrawingML beside a shape: [MS-OI29500] 3.1.4 ----

const TABLES = new Set<number>([ART.options, ART.moreOptions, ART.lastOptions]), METRO = 937, TEXT_FLOW = 136, OFFICE = 'http://schemas.microsoft.com/office/2006/relationships/';
const TWINS: Readonly<Record<string, string>> = { shapeXml: 'DrsShape', connectorXml: 'DrsConnector', pictureXml: 'DrsPicture', graphicFrameDoc: 'DrsE2oDoc' };

function checkTwin({ instance: count, data }: ArtRecord, tell: Tell): void {
  for (let i = 0, at = count * 6; i < count; i++) {
    const code = u16(data, i * 6), length = u32(data, i * 6 + 2);
    if (code & 0x8000 && (code & 0x3fff) === METRO) checkPackage(data.subarray(at, at + length), tell);
    if (code & 0x8000) at += length;
  }
}
const OWN_MEDIA = /<p:ext uri="\{492506CB-EA55-40ED-8210-93AD78D3861E\}">.*(?=<\/p:extLst><\/p:nvPr>)/s;
function checkPackage(blob: Uint8Array, tell: Tell): void {
  try {
    const files = readZip(blob), text = (name: string): string => new TextDecoder().decode(files.get(name)?.read()), types = text('[Content_Types].xml');
    const links = [...text('_rels/.rels').matchAll(/<Relationship (?=[^>]*Type="([^"]*)")(?=[^>]*Target="\/?([^"]*)")/g)].map(([, type = '', target = '']) => [type.replace(OFFICE, ''), target] as const);
    const has = (target: string, type: string): boolean => types.includes(`PartName="/${target}" ContentType="application/vnd.ms-office.${type}+xml"`) && files.has(target);
    const down = links.find(([type]) => type === 'downRev')?.[1];
    if (!down || !has(down, 'DrsDownRev') || !/<a:downRevStg [^>]*shapeCheckSum="/.test(text(down))) tell('The DrawingML beside a shape does not say whether the older shape was changed');
    // PowerPoint ends at once if there is one; what we keep of it for ourselves is in an extension of our own.
    for (const [, target] of links) for (const [application] of text(target).matchAll(/<p:nvPr>.*?<\/p:nvPr>/gs)) if (/<(?:a:\w+File|p14:media) /.test(application.replace(OWN_MEDIA, ''))) tell('The DrawingML beside a shape has a film or a sound', target);
    for (const [type, target] of links) if (type !== 'downRev' && !(TWINS[type] && has(target, TWINS[type]))) tell('What is beside a shape is nothing that Office has there', `${type} ${target}`);
  } catch (error) { tell('The DrawingML beside a shape cannot be opened', String(error)); }
}

// ---- what refers to what ----

interface Listed { readonly id: number; readonly part: ArtRecord; readonly texts: readonly (readonly ArtRecord[])[] }

class Checker {
  readonly #parts: ReadonlyMap<number, ArtRecord>;
  readonly #document: ArtRecord;
  readonly #tell: Tell;
  readonly #group: ArtGroup | undefined;
  readonly #texts: Texts;
  readonly #objects = new Set<number>();
  readonly #links = new Set<number>();
  readonly #sounds: ReadonlySet<number>;
  readonly #known = new Set<number>();     // the numbers of all shapes
  #general = 0;                            // whether text in no placeholder is bold or italic: on all levels as on the first of the document's style

  constructor(parts: ReadonlyMap<number, ArtRecord>, document: ArtRecord, pictures: Uint8Array | undefined, tell: Tell) {
    [this.#parts, this.#document, this.#tell] = [parts, document, tell];
    const group = child(child(document, PPT.drawingGroup), ART.group), fonts = children(child(child(document, PPT.environment), PPT.fonts), PPT.font);
    if (!group) tell('The document has no group of drawings');
    this.#group = group && checkGroup(group, pictures, tell);
    fonts.forEach(({ instance, data }, i) => { if (instance !== i || data.length !== 68) tell('A font does not have the number of its place', `${instance} for ${i}`); });
    this.#texts = { fonts: fonts.length, link: (record) => this.#checkAction(record) };
    this.#sounds = new Set(children(child(document, PPT.sounds), PPT.sound).map((sound) => Number.parseInt(new TextDecoder('utf-16le').decode(child(sound, PPT.string, 2)?.data), 10)));
    for (const style of children(child(document, PPT.environment), PPT.masterStyle)) this.#general = checkMasterStyle(style, fonts.length, tell)[0] ?? 0;
    this.#readObjects();
  }

  check(): void {
    const tell = this.#tell, atom = child(this.#document, PPT.documentAtom)?.data;
    if (this.#document.children[0]?.type !== PPT.documentAtom || !child(this.#document, PPT.end)) tell('The document does not begin with its head or has no end');
    if (!atom || atom.length !== 40) { tell('The document has no head'); return; }
    for (const [at, type, name] of [[24, PPT.notes, 'notes'], [28, PPT.handout, 'handouts']] as const) {
      const id = u32(atom, at);
      if (id && this.#parts.get(id)?.type !== type) tell(`The master of the ${name} is not there`, id);
      else if (id) this.#checkPage(this.#parts.get(id)!, name === 'notes' ? 'notes master' : 'handout master', []);
    }
    const masters = this.#listed(MASTERS, [PPT.master, PPT.slide]), slides = this.#listed(SLIDES, [PPT.slide]), notes = this.#listed(NOTES, [PPT.notes]);
    if (!masters.length) tell('The document has no master');
    for (const { id, part } of masters) if (id <= LAST_SLIDE) tell('A master has a number below those of masters', `${id} of ${part.type}`);
    for (const { id } of slides) if (id < FIRST_SLIDE || id > LAST_SLIDE) tell('A slide has a number that slides do not have', id);
    for (const { part } of masters.filter(({ part }) => part.type === PPT.slide)) this.#checkMaster(part, masters.filter(({ part: { type } }) => type === PPT.master));
    for (const { part, id } of slides) {
      this.#checkMaster(part, masters);
      const own = u32(child(part, PPT.slideAtom)?.data ?? new Uint8Array(24), 16), on = notes.find((one) => one.id === own);
      if (own && !on) tell('The notes of a slide are not there', own);
      else if (on && u32(child(on.part, PPT.notesAtom)?.data ?? new Uint8Array(8)) !== id) tell('Notes are of another slide than the one that has them', `${id}`);
    }
    const styles = (page: ArtRecord): Weights | undefined => {
      const id = u32(child(page, PPT.slideAtom)?.data ?? new Uint8Array(24), 12), above = masters.find((one) => one.id === id)?.part;
      return page.type === PPT.master ? this.#checkStyles(page) : above && above !== page ? styles(above) : undefined;
    };
    for (const { part, texts } of [...masters, ...slides, ...notes]) this.#checkPage(part, part.type === PPT.slide ? 'slide' : part.type === PPT.master ? 'master' : 'notes', texts, styles(part));
  }

  // The parts in a list, each with its texts of the outline.
  #listed(instance: number, types: readonly number[]): Listed[] {
    const tell = this.#tell, list = child(this.#document, PPT.slides, instance), found: { id: number; part: ArtRecord; texts: ArtRecord[][] }[] = [];
    let expected = 0;
    const finish = (): void => { const last = found.at(-1); if (last && last.texts.length > expected) tell('A slide has more texts in the outline than it says', `${last.texts.length} for ${expected}`); };
    for (const record of list?.children ?? []) {
      if (record.type === PPT.persist) {
        finish();
        const part = this.#parts.get(u32(record.data)), id = u32(record.data, 12);
        if (record.data.length !== 20) tell('An entry of a list of slides has another length than 20', record.data.length);
        if (!part || !types.includes(part.type)) { tell('A slide in the list is not there', `${u32(record.data)} is ${part?.type}`); return found; }
        if (found.some((one) => one.id === id || one.part === part)) tell('Two slides have the same number', id);
        found.push({ id, part, texts: [] });
        expected = u32(record.data, 8);
      } else if (record.type === 3999) found.at(-1)?.texts.push([record]);
      else found.at(-1)?.texts.at(-1)?.push(record);
    }
    finish();
    return found;
  }

  #checkMaster(slide: ArtRecord, masters: readonly Listed[]): void {
    const atom = child(slide, PPT.slideAtom)?.data, id = atom && u32(atom, 12), master = masters.find((one) => one.id === id), made = child(slide, PPT.madeOf)?.data;
    if (slide.children[0]?.type !== PPT.slideAtom || atom?.length !== 24) this.#tell('A slide does not begin with its head');
    if (!master) { this.#tell('The master of a slide is not there', id); return; }
    if (!made) return;
    // The master that is named here is that of the .pptx file; PowerPoint often says 1.
    const layout = u16(made, 4);
    if (master.part.type === PPT.master && layout && !children(master.part, PPT.layout, layout).length) this.#tell('The layout of a slide is not there', layout);
  }

  #checkStyles(page: ArtRecord): Weights {
    const weights: number[][] = [];
    for (const style of children(page, PPT.masterStyle)) weights[style.instance] = checkMasterStyle(style, this.#texts.fonts, this.#tell, weights[LIKE[style.instance] ?? -1]);
    weights[OTHER] = Array.from({ length: 5 }, () => this.#general);
    return weights;
  }

  #checkPage(page: ArtRecord, kind: string, listed: readonly (readonly ArtRecord[])[], weights?: Weights): void {
    const tell = this.#tell, texts: Texts = { ...this.#texts, weights }, drawing = child(child(page, PPT.drawing), ART.drawing);
    if (!child(page, PPT.scheme, 1)) tell('A page has no colors', kind);
    for (const { data } of children(page, PPT.scheme)) if (data.length !== 32) tell('A scheme does not have eight colors', data.length);
    if (!drawing) { tell('A page has no drawing', kind); return; }
    const shapes = this.#group ? checkDrawing(drawing, this.#group, this.#known, tell) : [], used = new Set<number>();
    for (const text of listed) checkText(text, texts, tell);
    for (const shape of shapes) this.#checkShape(shape, listed, texts, used);
    const ids = new Set(shapes.map(({ id }) => id));
    this.#checkTargets(page, ids);
  }

  #checkShape({ record }: ArtShape, listed: readonly (readonly ArtRecord[])[], texts: Texts, used: Set<number>): void {
    const tell = this.#tell, client = child(record, ART.client), text = child(record, ART.text), anchor = child(record, ART.anchor), at = child(client, PPT.placeholder)?.data, object = child(client, PPT.objectRef)?.data;
    for (const table of record.children) if (TABLES.has(table.type)) {
      checkTwin(table, tell);
      const flow = options(table, () => {}).get(TEXT_FLOW);
      if (text && flow !== undefined && flow > 1) tell('Text runs in a way that PowerPoint does not know, and shows as if it were not turned', flow);
    }
    if (anchor && anchor.data.length !== 8 && anchor.data.length !== 16) tell('Where a shape is takes neither 8 nor 16 bytes', anchor.data.length);
    if (at) {
      const place = i32(at), type = at[4]!;
      if (at[5]! > 2 || type > 26) tell('A placeholder is of a kind that there is not', `${type}, size ${at[5]}`);
      if (place >= 0 && used.has(place)) tell('Two placeholders have the same place', place);
      if (place >= 0) used.add(place);
    }
    if (object && !this.#objects.has(u32(object))) tell('A shape shows an object that is not there', u32(object));
    for (const action of client?.children ?? []) if (action.type === 4082) this.#checkAction(action);
    if (!text) return;
    const reference = child(text, 3998)?.data, index = reference && u32(reference);
    if (index !== undefined && !listed[index]) tell('A shape has a text of the outline that is not there', index);
    if (index === undefined) checkText(text.children, texts, tell);
  }

  // What is clicked, or passed over.
  #checkAction(record: ArtRecord): void {
    const atom = child(record, PPT.action)?.data, tell = this.#tell;
    if (atom?.length !== 16) { tell('An action has no head'); return; }
    const sound = u32(atom), link = u32(atom, 4), [kind, , jump] = atom.subarray(8);
    if (kind! > 7 || jump! > 6) tell('An action is of a kind that there is not', `${kind}, jump ${jump}`);
    if (sound && !this.#sounds.has(sound)) tell('An action has a sound that is not there', sound);
    if (link && !this.#links.has(link)) tell('An action has a link that is not there', link);
  }

  #readObjects(): void {
    const list = child(this.#document, PPT.objects), seed = u32(child(list, PPT.objectsAtom)?.data ?? new Uint8Array(4)), tell = this.#tell, all: number[] = [];
    const go = (record: ArtRecord): void => {
      if (record.type === PPT.link) { all.push(u32(record.data)); this.#links.add(u32(record.data)); }
      else if (record.type === PPT.media) { all.push(u32(record.data)); this.#objects.add(u32(record.data)); }
      else if (record.type === PPT.oleObject) {
        const id = u32(record.data, 8), part = this.#parts.get(u32(record.data, 16));
        if (record.data.length !== 24) tell('The head of an object has another length than 24', record.data.length);
        if (u32(record.data, 16) && part?.type !== PPT.oleData && part?.type !== PPT.macros) tell('The data of an object is not there', u32(record.data, 16));
        all.push(id);
        this.#objects.add(id);
      } else record.children.forEach(go);
    };
    list?.children.forEach(go);
    if (new Set(all).size !== all.length) tell('Two objects have the same number');
    if (Math.max(0, ...all) > seed) tell('An object has a number higher than the highest', `${Math.max(0, ...all)} of ${seed}`);
  }

  // The shapes that animations move.
  #checkTargets(page: ArtRecord, ids: ReadonlySet<number>): void {
    const go = (record: ArtRecord): void => {
      if (record.type === PPT.visualShape && record.data.length >= 20 && u32(record.data) <= 1 && !ids.has(u32(record.data, 8))) this.#tell('An animation moves a shape that is not there', u32(record.data, 8));
      record.children.forEach(go);
    };
    for (const tag of children(child(page, PPT.list) ?? child(page, PROGRAM_TAGS), PPT.tag)) for (const { data } of children(tag, PPT.tagData)) {
      const added = artRecords(data, this.#tell, 'what a later version added');
      added.forEach(go);
      // These two PowerPoint does not open, though no specification says so: see test/office.test.ts.
      const last = added.findLastIndex(({ type }) => type === PPT.comment);
      if (added.slice(0, Math.max(0, last)).some(({ type }) => type !== PPT.comment)) this.#tell('Comments stand behind something else', added.map(({ type }) => type).join(' '));
    }
    if (child(page, PPT.footerDefaults)) this.#tell('A page says what its footers usually are', page.type);
  }
}
