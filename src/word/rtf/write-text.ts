// Writes texts. What RTF says of a paragraph or a run is complete, whatever its style is; to keep files small a run only
// says how it differs from what its paragraph's style makes of it, which is said once at the paragraph's start.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, Hyperlink, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { writeDate } from '../doc/values.ts';
import type {
  BookmarkStart, ClearingBreak, Comment, CommentEnd, CommentStart, FieldStart, InlineDrawing, MathEmbed, MoveMarker, Note, PermissionStart, PositionedTab, Ruby, SectionProps, Separator, Table, TableRow, WordDocument,
} from '../model.ts';
import { shortName, withShortCode, withShortName } from '../bookmark-names.ts';
import { sectionOf } from '../model.ts';
import { labelsOf, resolveNumber, resolveRun, resolveTable, type Label, type Place, type ResolvedParagraph, type ResolvedTable, type TextLabels } from '../resolve/index.ts';
import { characterChange, completeRun, PARD, paragraphToSay, wholeParagraph } from './absolute.ts';
import { fontWords, writeCharacter } from './character.ts';
import { fromBase64 } from '../../core/base64.ts';
import { linkCode, linkOn, rubyCode, splitInstruction, writeFormField } from './fields-write.ts';
import { groupCode } from './notes.ts';
import type { Numbers } from './numbers.ts';
import { escapeRtf, escapeSymbols, Output } from './output.ts';
import { writeParagraph } from './paragraph.ts';
import { writeSection } from './section.ts';
import { conditionWord } from './styles.ts';
import { writeCellProps, writeRowProps } from './table-props.ts';
import { twipsOf } from './codec.ts';

// What \pard means in the files that are written here: they always say it if there is space between scripts.
export const PLAIN_PARAGRAPH: ParagraphProps = { ...PARD, autoSpaceLatin: false, autoSpaceNumbers: false, adjustRightIndent: false, widowControl: true };
const SIGNS = /([\uf000-\uf0ff]+)/;       // of a symbol font
const EAST_ASIAN = /([\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]+)/;
const MOVES = { moveFromStart: 'mvfmf', moveFromEnd: 'mvfml', moveToStart: 'mvtof', moveToEnd: 'mvtol' } as const;
const TAB_LEADERS: Readonly<Record<string, string>> = { dot: 'ptabldot', middleDot: 'ptablmdot', hyphen: 'ptablminus', underscore: 'ptabluscore' };
const NOWHERE: Place = {};

export interface TextOptions {
  readonly place?: Place;
  readonly depth?: number;                 // how many tables it is in
  readonly end?: string;                   // what ends the last paragraph, instead of \par
  readonly labels?: TextLabels | undefined;
  readonly section?: SectionProps;         // of the last paragraphs. The text is a document's body, then
}

// How drawings and formulas are written.
export interface Helpers {
  drawing(drawing: InlineDrawing, writer: TextWriter): void;
  math(math: MathEmbed, writer: TextWriter): void;
}

interface Here {                           // the paragraph that is being written
  readonly begin: string;                  // sets it up
  readonly base: CharacterProps;           // how its text looks, complete
  readonly resolved: ResolvedParagraph;
  readonly place: Place;
  readonly depth: number;
}

export class TextWriter {
  readonly out: Output;
  readonly numbers: Numbers;
  readonly document: WordDocument;
  readonly #plain: CharacterProps;         // what \plain means: the document's defaults
  readonly #helpers: Helpers;
  readonly #names = new Map<string, string>(); // of bookmarks and moves, by their ids
  readonly #comments: ReadonlyMap<string, number>;
  readonly #begun = new Set<string>();     // comments that are written: Word opens no file that has one twice, as tracked changes may leave it
  readonly #ended = new Set<string>();
  readonly editors: string[] = [];
  isInTable = false;
  #cell = '';                              // what paragraphs of the cell say of its place in the table's style

  constructor(out: Output, numbers: Numbers, plain: CharacterProps, helpers: Helpers) {
    [this.out, this.numbers, this.document, this.#plain, this.#helpers] = [out, numbers, numbers.document, plain, helpers];
    this.#comments = new Map(Object.keys(this.document.comments).map((id, i) => [id, i + 1]));
  }

  // ---- blocks ----

  text(text: RichText, options: TextOptions = {}): void {
    const { place = NOWHERE, depth = 0, end = '\\par', section } = options, { blocks } = text, labels = options.labels ?? labelsOf(this.document, text);
    const sections = section && [...blocks.flatMap((block) => { const props = isParagraph(block) ? sectionOf(block.props) : undefined; return props ? [props] : []; }), section];
    const wasInTable = this.isInTable;
    this.isInTable = depth > 0;
    let which = 0;
    if (sections) this.#section(sections[which]!);
    const last = blocks.findLastIndex((block) => isParagraph(block));
    blocks.forEach((block, i) => {
      if (isParagraph(block)) {
        const isEnd = sections !== undefined && sectionOf(block.props) !== undefined;
        this.#paragraph(block, { place, depth, end: isEnd ? '\\sect' : i === last ? end : '\\par', label: labels.paragraphs.get(i) });
        if (isEnd) this.#section(sections[++which]!);
      } else if (block.type === 'table') this.#table(block as unknown as Table, place, depth, labels.tables.get(i));
      else this.#marker(block, undefined);
    });
    this.isInTable = wasInTable;
  }

  #section(props: SectionProps): void {
    this.numbers.section = props;
    this.out.add(`${writeSection(props, this.numbers)}\n`);
    const { headers, footers } = props, hasEven = this.document.settings.evenAndOddHeaders || headers?.even !== undefined || footers?.even !== undefined;
    const write = (word: string, id: string | undefined): void => {
      const text = id === undefined ? undefined : entryOf(this.document.headers, id);
      if (!text) return;
      this.out.add(`{\\${word} `);
      this.text(text);
      this.out.add('}\n');
    };
    for (const [kind, variants] of [['header', headers], ['footer', footers]] as const) {
      write(`${kind}l`, variants?.even);
      write(hasEven ? `${kind}r` : kind, variants?.default);
    }
    write('headerf', headers?.first);
    write('footerf', footers?.first);
  }

  // What stands before a paragraph's text, and how its text looks if it says nothing.
  #setUp(props: ParagraphProps, place: Place, depth: number): Here {
    const { section: _, formatChange, ...own } = props, { words, resolved } = this.#words(own, place), base = completeRun(resolveRun(this.document, {}, resolved).props);
    const change = formatChange ? `${writeParagraph({ formatChange }, this.numbers)}{\\*\\oldpprops\\pard${this.#words(formatChange.before, NOWHERE).words}}` : '';
    const begin = `\\pard\\plain ${words}${depth ? `\\intbl${depth > 1 ? `\\itap${depth}` : ''}${this.#cell}` : ''}${change}${this.look(characterChange(base, this.#plain))}`;
    return { resolved, base, begin, place, depth };
  }
  #words(props: ParagraphProps, place: Place): { readonly words: string; readonly resolved: ResolvedParagraph } {
    const { resolved, paragraph } = wholeParagraph(this.document, props, place), { style } = resolved, { style: _, list: _1, ...rest } = paragraphToSay(paragraph, PLAIN_PARAGRAPH, this.#styled(style));
    const { list } = resolved.props, number = list ? this.numbers.list(list.id) : undefined, isNamed = style !== undefined && !entryOf(this.document.styles, style)?.default;
    return { resolved, words: `${writeParagraph({ ...rest, ...(isNamed && { style }) }, this.numbers)}${number === undefined ? '' : `\\ls${number}\\ilvl${list!.level}`}` };
  }

  // What paragraphs of a style look like.
  readonly #styles = new Map<string | undefined, ParagraphProps>();
  #styled(style: string | undefined): ParagraphProps {
    let found = this.#styles.get(style);
    if (!found) this.#styles.set(style, (found = wholeParagraph(this.document, style === undefined ? {} : { style }, NOWHERE).paragraph));
    return found;
  }

  #paragraph(block: Paragraph, { place, depth, end, label }: { readonly place: Place; readonly depth: number; readonly end: string; readonly label: Label | undefined }): void {
    const here = this.#setUp(block.props, place, depth), { out } = this;
    out.add(here.begin);
    if (label?.text) out.add(`{\\listtext\\pard\\plain${lead(this.look(characterChange(completeRun(resolveNumber(this.document, block.mark, here.resolved).props), this.#plain)) || ' ')}${escapeSymbols(label.text)}\\tab}`);
    this.content(block.content, here);
    if (!block.open || end !== '\\par') {
      const mark = block.mark && this.#difference(block.mark, here);
      // Without an end of its own, it looks as whatever was said last.
      out.add(mark ? (end ? `{${mark}${end}}\n` : mark) : `${end}\n`);
    }
  }

  // ---- inlines ----

  // Fields are groups. One that begins in this paragraph may end in a later one, inside of which the paragraphs are;
  // when it ends, what was said since is forgotten, and has to be said again.
  #open: Here[] = [];

  content(content: readonly Inline[], here: Here): void {
    const linked = linkedFields(content);
    let link: Hyperlink | undefined, inside = 0; // of how many fields that are linked as a whole
    const unlink = (): void => { if (link) this.out.add('}}'); link = undefined; };
    for (const inline of content) {
      const { text, embed, props } = inline, isStart = embed?.type === 'fieldStart', isEnd = embed?.type === 'fieldEnd';
      const wanted = inside || linked.has(inline) || !(isStart || isEnd) ? props.link ?? linkOn(embed) : undefined;
      if (!equal(wanted, link)) {
        unlink();
        if (wanted) {
          link = wanted;
          this.out.add(`{\\field{\\*\\fldinst{${escapeRtf(withShortName(linkCode(link)))}}}{\\fldrslt`);
        }
      }
      if (link && isStart) inside++;
      if (text !== undefined) this.#run(text, props, here);
      else this.#embed(embed!, props, here);
      if (inside && isEnd) inside--;
    }
    unlink();
  }

  #difference(props: CharacterProps, { resolved, base }: Here): string {
    const { style, link: _, formatChange, inserted, deleted, movedFrom, movedTo } = props, wanted = completeRun(resolveRun(this.document, props, resolved).props);
    const { style: _1, formatChange: _2, inserted: _3, deleted: _4, movedFrom: _5, movedTo: _6, link: _7, ...different } = characterChange(wanted, base);
    const known = entryOf(this.document.styles, style ?? ''), isOwn = known?.type === 'character' && !known.default;
    const change = formatChange && `{\\*\\oldcprops\\plain ${this.look(characterChange(completeRun(resolveRun(this.document, formatChange.before, resolved).props), this.#plain))}}`;
    return `${this.look({ ...different, ...(isOwn && { style }), ...(formatChange && { formatChange }), ...(inserted && { inserted }), ...(deleted && { deleted }), ...(movedFrom && { movedFrom }), ...(movedTo && { movedTo }) })}${change ?? ''}`;
  }
  look = (props: CharacterProps): string => writeCharacter(props, this.numbers);

  #run(text: string, props: CharacterProps, here: Here): void {
    const { out } = this;
    if (props.font?.symbol !== undefined) {
      // Letters beside the signs are in the font that letters have, and would be signs in this one.
      const { symbol: _, ...font } = props.font;
      text.split(SIGNS).forEach((part, i) => {
        if (i % 2) out.add(`{${lead(this.#difference(props, here))}${escapeSymbols(part)}}`);
        else if (part) this.#run(part, { ...props, font }, here);
      });
      return;
    }
    const look = this.#difference(props, here);
    const font = EAST_ASIAN.test(text) && !props.rtl && !props.complex ? resolveRun(this.document, props, here.resolved).props.font : undefined, isMixed = font?.eastAsian !== undefined && font.eastAsian !== font.latin;
    if (!isMixed) out.add(`{${lead(look)}${escapeRtf(text)}}`);
    else text.split(EAST_ASIAN).forEach((part, i) => { if (part) out.add(`{${lead(look + (i % 2 ? fontWords(font, this.numbers, 'eastAsian') : ''))}${escapeRtf(part)}}`); });
  }

  #embed(embed: Embed, props: CharacterProps, here: Here): void {
    const { out } = this, look = (): string => this.#difference(props, here);
    switch (embed.type) {
      case 'fieldStart': this.#field(embed as FieldStart, props, here); break;
      case 'fieldEnd': this.#endField(here); break;
      case 'footnote': case 'endnote': this.#note(embed as Note, look()); break;
      case 'noteMark': out.add(`{${look()}\\chftn}`); break;
      case 'drawing': out.add(`{${look()}`); this.#helpers.drawing(embed as InlineDrawing, this); out.add('}'); break;
      case 'math': out.add(`{${look()}`); this.#helpers.math(embed as MathEmbed, this); out.add('}'); break;
      case 'ruby': {
        const { before, between, after } = rubyCode(embed as Ruby), { text, base } = embed as Ruby;
        out.add(`{\\field{\\*\\fldinst{${lead(look())}${escapeRtf(before)}}`);
        this.#inlines(text, here);
        out.add(`{${lead(look())}${escapeRtf(between)}}`);
        this.#inlines(base, here);
        out.add(`{${lead(look())}${escapeRtf(after)}}}{\\fldrslt }}`);
        break;
      }
      case 'positionedTab': {
        const { align, relativeTo, leader } = embed as PositionedTab;
        out.add(`{${look()}\\${entryOf(TAB_LEADERS, leader ?? '') ?? 'ptablnone'}\\p${relativeTo === 'margin' ? 'mar' : 'ind'}tabq${align[0]}}`);
        break;
      }
      case 'clearingBreak': out.add(`{${look()}\\lbr${{ left: 1, right: 2, all: 3 }[(embed as ClearingBreak).side]}\\line }`); break;
      case 'separator': out.add(`{${look()}\\chftnsep${(embed as Separator).continued ? 'c' : ''}}`); break;
      default: this.#marker(embed, here);
    }
  }
  #inlines({ blocks }: RichText, here: Here): void {
    for (const block of blocks) if (isParagraph(block)) this.content(block.content, here);
  }

  // ---- fields ----

  #field(field: FieldStart, props: CharacterProps, here: Here): void {
    const { out } = this, { instruction, code, dirty, locked, form, data } = field, look = this.#difference(props, here);
    out.add(`{\\field${dirty ? '\\flddirty' : ''}${locked ? '\\fldlock' : ''}{\\*\\fldinst`);
    if (code) {
      const made = withShortCode(code);
      this.apart(() => (made.blocks.length > 1 ? this.text(made, { place: here.place, depth: here.depth, end: '' }) : this.#inlines(made, here)));
    } else {
      for (const part of splitInstruction(` ${withShortName(instruction)} `)) {
        if (part.type === 'text') out.add(`{${lead(look)}${escapeRtf(part.text)}}`);
        else out.add({ start: '{\\field{\\*\\fldinst', result: '}{\\fldrslt', end: '}}' }[part.type]);
      }
    }
    if (form) out.add(writeFormField(form));
    if (data) out.add(`{\\*\\datafield ${hexOf(data)}}`);
    out.add('}{\\fldrslt');
    this.#open.push(here);
  }
  #endField(here: Here): void {
    const open = this.#open.pop();
    if (!open) return;
    this.out.add('}}');
    if (open !== here) this.out.add(here.begin);
  }
  // Runs `write` as something with fields of its own, of which none stays open.
  apart(write: () => void): void {
    const outer = this.#open;
    this.#open = [];
    write();
    this.out.add('}}'.repeat(this.#open.length));
    this.#open = outer;
  }

  // ---- what is beside the text ----

  #note({ type, content, mark }: Note, look: string): void {
    // Word takes the preceding letter as the mark if none is written. An empty custom
    // mark needs a character of its own, so give it a zero-width word joiner.
    if (mark === '') mark = '\u2060';
    // Word puts the note after the first character of a custom mark, as in "[{\footnote …}1]".
    const split = mark && /^\S{2,10}(?<![.,:;])$/.test(mark) ? /^./u.exec(mark)![0].length : mark?.length;
    this.out.add(`{${mark === undefined ? `${look}\\chftn` : lead(look) + escapeRtf(mark.slice(0, split))}{\\footnote${type === 'endnote' ? '\\ftnalt' : ''} `);
    this.apart(() => this.text(content, { end: endOf(content) }));
    this.out.add(`}${escapeRtf(mark?.slice(split) ?? '')}}`);
  }

  // Markers take up no room, and most of them have no looks.
  #marker(embed: Embed, here: Here | undefined): void {
    const { out } = this, name = (id: string): string | undefined => this.#names.get(id);
    switch (embed.type) {
      case 'fieldStart': if (here) this.#field(embed as FieldStart, {}, here); break;
      case 'fieldEnd': if (here) this.#endField(here); break;
      case 'bookmarkStart': {
        const { id, name: given, columns } = embed as BookmarkStart, text = shortName(given);
        this.#names.set(`bookmark ${id}`, text);
        out.add(`{\\*\\bkmkstart${columns ? `\\bkmkcolf${columns[0]}\\bkmkcoll${columns[1]}` : ''} ${escapeRtf(text)}}`);
        break;
      }
      case 'bookmarkEnd': { const text = name(`bookmark ${(embed as CommentEnd).id}`); if (text !== undefined) out.add(`{\\*\\bkmkend ${escapeRtf(text)}}`); break; }
      case 'moveFromStart': case 'moveToStart': {
        const { id, name: text = `move${id}`, revision } = embed as MoveMarker;
        this.#names.set(`move ${id}`, text);
        out.add(`{\\*\\${MOVES[embed.type]} ${escapeRtf(text)}${revision ? ` ${hexOfNumber(this.numbers.author(revision.author), 2)}${hexOfNumber(writeDate(revision.date), 4)}` : ''}}`);
        break;
      }
      case 'moveFromEnd': case 'moveToEnd': { const text = name(`move ${(embed as MoveMarker).id}`); if (text !== undefined) out.add(`{\\*\\${MOVES[embed.type]} ${escapeRtf(text)}}`); break; }
      case 'permissionStart': {
        const { id, group, editor } = embed as PermissionStart;
        let who = group ? groupCode(group) ?? 'ffff' : 'ffff';
        if (!group && editor) {
          if (!this.editors.includes(editor)) this.editors.push(editor);
          who = (this.editors.indexOf(editor) + 1).toString(16).padStart(4, '0');
        }
        const code = `${who.slice(2)}${who.slice(0, 2)}0100${this.#permission(id)}`;
        this.#names.set(`permission ${id}`, code);
        out.add(`{\\*\\protstart ${code}}`);
        break;
      }
      case 'permissionEnd': { const code = name(`permission ${(embed as CommentEnd).id}`); if (code) out.add(`{\\*\\protend ${code}}`); break; }
      case 'commentStart': {
        const { id } = embed as CommentStart, number = this.#comments.get(id);
        if (number && !this.#begun.has(id)) out.add(`{\\*\\atrfstart ${number}}`);
        this.#begun.add(id);
        break;
      }
      case 'commentEnd': this.#comment((embed as CommentEnd).id); break;
      default: // content controls and the like are nothing RTF knows
    }
  }
  #permission = (id: string): string => (Number(id) >>> 0).toString(16).padStart(8, '0');

  #comment(id: string): void {
    const number = this.#comments.get(id), comment: Comment | undefined = entryOf(this.document.comments, id);
    if (!number || !comment || this.#ended.has(id)) return;
    this.#ended.add(id);
    const { author, initials = '', date, parent, content } = comment, above = parent === undefined ? undefined : this.#comments.get(parent);
    this.out.add(`{\\*\\atrfend ${number}}{\\*\\atnid ${escapeRtf(initials)}}{\\*\\atnauthor ${escapeRtf(author)}}\\chatn{\\*\\annotation{\\*\\atnref ${number}}`
      + `${date ? `{\\*\\atndate ${writeDate(date) | 0}}` : ''}${above ? `{\\*\\atnparent ${above - number}}` : ''}`);
    this.apart(() => this.text(content, { end: endOf(content) }));
    this.out.add('}');
  }

  // ---- tables ----

  #table(table: Table, place: Place, depth: number, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined): void {
    const { out, numbers } = this, resolved = resolveTable(this.document, table, place), inner = depth + 1, count = table.rows.length;
    const widths = table.columns.map((width) => twipsOf(width)), modern = Number(this.document.settings.compatibility['compatibilityMode'] ?? 0) >= 15;
    const styled = table.props.style === undefined ? undefined : numbers.style(table.props.style);
    const define = ({ props: { indent = 0, cellMargins: { start: margin = 0, end: other = 0 } = {} }, rows }: ResolvedTable, r: number, change = ''): string => {
      const { props, table: { width: total, ...whole }, cells } = rows[r]!;
      // Since Word 2013 the edge of a table is where its text was before. No RTF says so. LibreOffice needs the indent as well as the edge,
      // or else it takes the margin away twice.
      const edge = twipsOf(modern ? indent : indent - margin), gap = Math.round((twipsOf(margin) + twipsOf(other)) / 2);
      let at = props.columnsBefore ?? 0, right = edge + sum(widths, 0, at);
      return `\\trowd \\irow${r}\\irowband${r}${r === count - 1 ? '\\lastrow' : ''}\\trgaph${gap}\\trleft${right}`
        // LibreOffice makes a table in a cell as wide as the cell if it says that its width is automatic. Not to say it means the same.
        + writeRowProps(props, { ...whole, ...(total && (inner === 1 || total !== 'auto') && { width: total }), indent: modern ? indent + margin : indent }, numbers) + change
        + cells.map(({ props: cell }) => {
          const span = cell.span ?? 1, width = sum(widths, at, at + span) || (typeof cell.width === 'number' ? twipsOf(cell.width) : 0) || span * EMPTY_COLUMN;
          at += span;
          return `${writeCellProps(cell, numbers)}\\cellx${(right += width)}`;
        }).join('');
    };
    const before = tableBefore(table), old = before && resolveTable(this.document, before, place);
    table.rows.forEach((row, r) => {
      const { props, cells } = resolved.rows[r]!, by = old && changeOf(table, row);
      const definition = define(resolved, r, by && `\\trauth${numbers.author(by.author)}\\trdate${writeDate(by.date) | 0}{\\*\\oldtprops${define(old, r)}}`);
      if (inner === 1) out.add(`${definition}\n`);
      const outside = this.#cell;
      row.cells.forEach(({ content }, c) => this.apart(() => {
        this.#cell = styled === undefined ? '' : `${cells[c]!.conditions.map((condition) => `\\${conditionWord(condition)}`).join('')}\\yts${styled}`;
        this.text(content, { place: cells[c]!.place, depth: inner, end: inner === 1 ? '\\cell' : '\\nestcell{\\nonesttables\\tab}', labels: labels?.[r]?.[c] });
      }));
      this.#cell = outside;
      const { inserted, deleted } = props, mark = inserted || deleted ? this.look({ ...(inserted && { inserted }), ...(deleted && { deleted }) }) : '';
      if (inner === 1) out.add(`\\pard\\plain\\intbl{${mark}\\row}\n`);
      else out.add(`\\pard\\plain\\intbl\\itap${inner}{\\*\\nesttableprops${definition}${mark}\\nestrow}{\\nonesttables\\par}\n`);
    });
  }
}

// Who changed the formatting of a row, of what is in it or of the table, and the table as it was before that.
const changeOf = ({ props: table }: Table, { props: row, cells }: TableRow): Revision | undefined => row.formatChange ?? cells.find(({ props }) => props.formatChange)?.props.formatChange ?? table.formatChange;
const tableBefore = (table: Table): Table | undefined => (!table.rows.some((row) => changeOf(table, row)) ? undefined : {
  ...table, props: table.props.formatChange?.before ?? table.props,
  rows: table.rows.map((row) => ({ props: row.props.formatChange?.before ?? row.props, cells: row.cells.map((cell) => ({ ...cell, props: cell.props.formatChange?.before ?? cell.props })) })),
});
const EMPTY_COLUMN = 720;
const sum = (widths: readonly number[], from: number, to: number): number => widths.slice(from, to).reduce((total, width) => total + width, 0);

// Words before text: a space ends the last of them, but after a group it would be text itself.
const lead = (words: string): string => (!words || words.endsWith('}') ? words : `${words} `);

// The last paragraph of a note needs no end, unless there is nothing in it.
const endOf = ({ blocks }: RichText): string => { const last: Block | undefined = blocks.at(-1); return isParagraph(last) && last.content.some(({ text, embed }) => text || (embed && !/(?:Start|End)$/.test(embed.type))) ? '' : '\\par'; };
const hexOfNumber = (value: number, bytes: number): string => Array.from({ length: bytes }, (_, i) => ((value >>> (i * 8)) & 255).toString(16).padStart(2, '0')).join('');
const hexOf = (base64: string): string => Array.from(fromBase64(base64), (byte) => byte.toString(16).padStart(2, '0')).join('');

// The fields that stand in one link from their beginning to their end, such as the page number in a line of a table of contents.
function linkedFields(content: readonly Inline[]): ReadonlySet<Inline> {
  const found = new Set<Inline>(), open: { readonly start: Inline; readonly at: number }[] = [];
  let since = 0; // where the link began that this is in
  content.forEach((inline, i) => {
    if (i && !equal(inline.props.link, content[i - 1]!.props.link)) since = i;
    if (inline.embed?.type === 'fieldStart') open.push({ start: inline, at: i });
    else if (inline.embed?.type === 'fieldEnd') {
      const field = open.pop();
      if (field && inline.props.link && since <= field.at) found.add(field.start);
    }
  });
  return found;
}
