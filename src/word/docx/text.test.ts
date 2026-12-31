import { expect, test } from 'vitest';
import { apply } from '../../core/document/op.ts';
import { embedded, isParagraph, paragraph, plainText, richText, run, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note, Table, WordDocument, WordEmbed } from '../model.ts';
import { createDocument } from '../create.ts';
import { MAIN } from './parts.ts';
import { bodyOf, documentOf, fileOf, partOf, readPackage, written } from './testing.ts';

const p = (content: string, props = ''): string => (props || content ? `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${content}</w:p>` : '<w:p/>');
const r = (text: string, props = ''): string => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t>${text}</w:t></w:r>`;
const char = (type: string, more = ''): string => `<w:r><w:fldChar w:fldCharType="${type}"${more}/></w:r>`;
const code = (text: string): string => `<w:r><w:instrText xml:space="preserve"> ${text} </w:instrText></w:r>`;

test('a hyperlink around ruby never repeats inside its text or base', () => {
  const linked = (text: string) => `<w:hyperlink w:anchor="next">${text}</w:hyperlink>`;
  const ruby = `<w:r><w:ruby><w:rt>${linked(r('a'))}</w:rt><w:rubyBase>${linked(r('b'))}</w:rubyBase></w:ruby></w:r>`;
  const saved = bodyOf(documentOf(p(linked(r('before') + ruby + r('after')))));
  expect(saved.match(/<w:hyperlink /g)).toHaveLength(1);
  expect(saved).toContain(`<w:rt>${r('a')}</w:rt><w:rubyBase>${r('b')}</w:rubyBase>`);
  expect(saved).toContain(r('after') + '</w:hyperlink>');
});

const inlines = (text: RichText, index = 0): readonly Inline[] => {
  const block = text.blocks[index];
  return isParagraph(block) ? block.content : [];
};
// 'ab[bookmarkStart]c' for a paragraph.
const outline = ({ body }: { readonly body: RichText }, index = 0): string => inlines(body, index).map(({ text, embed }) => text ?? `[${embed!.type}]`).join('');
const shapes = ({ body }: WordDocument): string => body.blocks.map((block, index) => (isParagraph(block) ? outline({ body }, index) : `<${block.type}>`)).join('|');
const embedOf = <T extends WordEmbed['type']>({ body }: WordDocument, type: T): Extract<WordEmbed, { type: T }> =>
  body.blocks.flatMap((block) => (isParagraph(block) ? block.content.map(({ embed }) => embed) : [block])).find((embed) => embed?.type === type) as Extract<WordEmbed, { type: T }>;

// What is written is what was read, but for what says nothing.
const same = (...file: Parameters<typeof documentOf>): WordDocument => {
  const document = documentOf(...file);
  expect(bodyOf(document)).toBe(file[0]);
  return document;
};

test('runs that look the same are one', () => {
  const document = documentOf(p(`${r('a', '<w:b/>')}${r('b', '<w:b/>')}${r('c')}<w:proofErr w:type="spellStart"/>${r('d')}`));
  expect(inlines(document.body)).toEqual([{ text: 'ab', props: { bold: true } }, { text: 'cd', props: {} }]);
  expect(bodyOf(document)).toBe(p(`${r('ab', '<w:b/>')}${r('cd')}`));
});

test('characters that are elements', () => {
  const document = same(p('<w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:softHyphen/><w:t>d</w:t><w:noBreakHyphen/><w:t>e</w:t><w:br w:type="page"/><w:br w:type="column"/></w:r>'));
  expect(outline(document)).toBe('a\tb\vc\u00add\u2011e\f\x0e');
});

test('space at the ends of text counts only if it is said to', () => {
  const document = documentOf(p('<w:r><w:t> a </w:t></w:r><w:r><w:t xml:space="preserve"> b\n </w:t></w:r>'));
  expect(outline(document)).toBe('a b  ');
});

test('symbols keep their font', () => {
  const document = documentOf(p('<w:r><w:sym w:font="Wingdings" w:char="F04A"/><w:sym w:font="Symbol" w:char="61"/><w:t>x</w:t></w:r>'));
  expect(inlines(document.body)).toEqual([{ text: '\uf04a', props: { font: { symbol: 'Wingdings' } } }, { text: '\uf061', props: { font: { symbol: 'Symbol' } } }, { text: 'x', props: {} }]);
  expect(bodyOf(document)).toBe(p('<w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r><w:r><w:sym w:font="Symbol" w:char="F061"/></w:r><w:r><w:t>x</w:t></w:r>'));
});

test('markers between paragraphs go into the next one, and those at the end into the last', () => {
  const document = documentOf(`<w:bookmarkStart w:id="7" w:name="a"/>${p(r('x'))}<w:bookmarkEnd w:id="7"/><w:bookmarkStart w:id="3" w:name="b"/>${p(r('y'))}<w:bookmarkEnd w:id="3"/>`);
  expect(shapes(document)).toBe('[bookmarkStart]x|[bookmarkEnd][bookmarkStart]y[bookmarkEnd]');
  expect(embedOf(document, 'bookmarkStart')).toEqual({ type: 'bookmarkStart', id: '0', name: 'a' });
});

test('starts without an end, ends without a start and names that are taken do no harm', () => {
  const document = documentOf(p(`<w:bookmarkEnd w:id="1"/>${r('a')}<w:bookmarkStart w:id="1" w:name="x"/>${r('b')}<w:bookmarkStart w:id="2" w:name="X"/>${r('c')}<w:bookmarkEnd w:id="2"/>`));
  expect(outline(document)).toBe('a[bookmarkStart][bookmarkEnd]bc');
});

test('a bookmark that does not end takes no name from one that does', () => {
  const mark = (type: string, id: string, name?: string): Inline => embedded({ type, id, ...(name && { name }) } as WordEmbed);
  const text = [mark('bookmarkStart', '1', 'x'), mark('bookmarkStart', '2', 'x'), run('a'), mark('bookmarkEnd', '2')];
  expect(bodyOf(createDocument([paragraph(text)]))).toBe(p(`<w:bookmarkStart w:id="1" w:name="x"/>${r('a')}<w:bookmarkEnd w:id="1"/>`));
});

// ---- fields ----

test('a field has its code on its start, and its result between start and end', () => {
  const document = same(p(`${char('begin')}${code('PAGE')}${char('separate')}${r('1', '<w:b/>')}${char('end')}`));
  expect(outline(document)).toBe('[fieldStart]1[fieldEnd]');
  expect(embedOf(document, 'fieldStart')).toEqual({ type: 'fieldStart', instruction: 'PAGE' });
});

test('result-free Word EQ phonetic guides retain both formatted runs through a native ruby', () => {
  const begin = 'EQ \\* jc2 \\* "Font:Kozuka Mincho Pro R" \\* hps16 \\o\\ad(\\s\\up 19(';
  const part = (text: string, size: number) => `<w:r><w:rPr><w:sz w:val="${size}"/></w:rPr><w:instrText>${text}</w:instrText></w:r>`;
  const result = documentOf(p(char('begin') + part(begin, 40) + part('にがつ', 16) + part('),二月)', 40) + char('end') + r('!')));
  for (const doc of [result, documentOf(bodyOf(result))]) {
    expect(outline(doc)).toBe('[ruby]!');
    const ruby = embedOf(doc, 'ruby');
    expect(ruby).toMatchObject({ align: 'distributeSpace', size: 8, raise: 19 });
    expect(inlines(ruby.text)).toMatchObject([{ text: 'にがつ', props: { size: 8 } }]);
    expect(inlines(ruby.base)).toMatchObject([{ text: '二月', props: { size: 20 } }]);
  }
  const simple = documentOf(p('<w:fldSimple w:instr="EQ \\* jc0 \\* hps10 \\o(\\s\\up 9(きょう);今日)"/>'));
  expect(plainText(embedOf(simple, 'ruby').base)).toBe('今日');
});

test('an EQ field keeps its result, state or unrelated equation', () => {
  const guide = code('EQ \\* jc0 \\* hps10 \\o(\\s\\up 9(きょう),今日)');
  const result = documentOf(p(char('begin') + guide + char('separate') + r('today') + char('end')
    + char('begin', ' w:fldLock="1"') + guide + char('end')
    + char('begin') + code('EQ \\* MERGEFORMAT \\o(\\s\\up 9(x),y)') + char('end')));
  expect(outline(result)).toBe('[fieldStart]today[fieldEnd][fieldStart][fieldEnd][fieldStart][fieldEnd]');
});

test('the text of a button, which has no result, is there where the result would be', () => {
  const document = documentOf(p(`${char('begin')}${code('MACROBUTTON Tick ')}<w:r><w:rPr><w:b/></w:rPr><w:instrText>click</w:instrText></w:r>${char('end')}<w:fldSimple w:instr="GOTOBUTTON Here go"/>`));
  expect(outline(document)).toBe('[fieldStart]click[fieldEnd][fieldStart]go[fieldEnd]');
  expect(embedOf(document, 'fieldStart')).toMatchObject({ instruction: 'MACROBUTTON Tick  click', code: {} });
  expect(outline(documentOf(bodyOf(document)))).toBe(outline(document));
});

test('fields within the code of another', () => {
  const inner = `${char('begin')}${code('PAGE')}${char('separate')}<w:r><w:instrText>1</w:instrText></w:r>${char('end')}`;
  const document = documentOf(p(`${char('begin')}<w:r><w:instrText xml:space="preserve"> IF </w:instrText></w:r>${inner}<w:r><w:instrText xml:space="preserve"> = 1 "a" </w:instrText></w:r>${char('separate')}${r('a')}${char('end')}`));
  expect(embedOf(document, 'fieldStart').instruction).toBe('IF \x13 PAGE \x141\x15 = 1 "a"');
  expect(outline(documentOf(bodyOf(document)))).toBe('[fieldStart]a[fieldEnd]');
  expect(embedOf(documentOf(bodyOf(document)), 'fieldStart')).toEqual(embedOf(document, 'fieldStart'));
});

test('a code with paragraphs in it is kept as it stood', () => {
  const document = same(`${p(`${r('x')}${char('begin')}${code('IF')}`, '<w:jc w:val="center"/>')}${p(`${code('b')}${char('separate')}${r('c')}${char('end')}`)}`);
  expect(shapes(document)).toBe('x[fieldStart]c[fieldEnd]');
  expect(embedOf(document, 'fieldStart').code!.blocks).toHaveLength(2);
});

test('simple fields, and fields that do not end', () => {
  const document = documentOf(p(`<w:fldSimple w:instr=" AUTHOR " w:dirty="1"><w:fldData>QUJD</w:fldData>${r('me')}</w:fldSimple>${char('begin')}${code('PAGE')}${r('x')}`));
  expect(outline(document)).toBe('[fieldStart]me[fieldEnd]x');
  expect(embedOf(document, 'fieldStart')).toEqual({ type: 'fieldStart', instruction: 'AUTHOR', dirty: true, data: 'QUJD' });
});

test('form fields', () => {
  const data = '<w:ffData><w:name w:val="Pick"/><w:enabled/><w:calcOnExit w:val="0"/><w:ddList><w:result w:val="1"/><w:listEntry w:val="a"/><w:listEntry w:val="b"/></w:ddList></w:ffData>';
  const document = same(p(`<w:r><w:fldChar w:fldCharType="begin">${data}</w:fldChar></w:r>${code('FORMDROPDOWN')}${char('end')}`));
  expect(embedOf(document, 'fieldStart').form).toEqual({ type: 'dropdown', name: 'Pick', enabled: true, selected: 1, entries: ['a', 'b'], extra: '<w:calcOnExit w:val="0"/>' });
});

// ---- around runs ----

test('links go around runs, and around what is wholly in them', () => {
  const link = (content: string): string => `<w:hyperlink w:anchor="there" w:tooltip="Go" w:history="1">${content}</w:hyperlink>`;
  const document = same(p(`${r('a')}${link(`${r('b')}<w:sdt><w:sdtPr/><w:sdtContent>${r('c')}</w:sdtContent></w:sdt>${r('d', '<w:b/>')}`)}`));
  expect(inlines(document.body)[1]).toEqual({ text: 'b', props: { link: { anchor: 'there', tooltip: 'Go' } } });
});

// Word does not open a document in which a field begins in a link and ends outside of it.
test('a field that is only partly in a link is not cut by it', () => {
  const link = (content: string): string => (content && `<w:hyperlink w:anchor="there" w:history="1">${content}</w:hyperlink>`), begin = char('begin') + code('PAGE') + char('separate');
  const written = (...paragraphs: string[]): string => bodyOf(documentOf(paragraphs.map((one) => p(one)).join('')));
  const whole = `${link(r('a') + begin + r('1') + char('end') + r('b'))}`;
  expect(written(whole)).toContain(p(whole));
  expect(written(link(r('a') + begin + r('1')) + r('2') + char('end'))).toContain(p(link(r('a')) + begin + link(r('1')) + r('2') + char('end')));
  expect(written(begin + r('1') + link(r('2') + char('end') + r('b')))).toContain(p(begin + r('1') + link(r('2')) + char('end') + link(r('b'))));
  // from one paragraph to another
  expect(written(link(r('a') + begin + r('1')), link(r('2') + char('end') + r('b')))).toContain(p(link(r('a')) + begin + link(r('1'))) + p(link(r('2')) + char('end') + link(r('b'))));
});

test('links to addresses, through relationships', () => {
  const document = documentOf(p(`<w:hyperlink r:id="there" w:anchor="part">${r('a')}</w:hyperlink><w:hyperlink r:id="none">${r('b')}</w:hyperlink>`), {}, { there: 'https://example.com/' });
  expect(inlines(document.body)).toEqual([{ text: 'a', props: { link: { url: 'https://example.com/', anchor: 'part' } } }, { text: 'b', props: {} }]);
  expect(bodyOf(document)).toContain('<w:hyperlink r:id="rId1" w:anchor="part" w:history="1">');
});

test('tracked changes, one within the other', () => {
  const change = (kind: string, id: number, content: string): string => `<w:${kind} w:id="${id}" w:author="A" w:date="2024-01-02T03:04:05Z">${content}</w:${kind}>`;
  const deleted = '<w:r><w:delText>c</w:delText></w:r>';
  const document = documentOf(p(`${r('a')}${change('ins', 1, r('b') + change('del', 2, deleted))}${change('moveFrom', 3, r('d'))}`));
  expect(inlines(document.body).map(({ props }) => Object.keys(props))).toEqual([[], ['inserted'], ['inserted', 'deleted'], ['movedFrom']]);
  expect(bodyOf(document)).toBe(p(`${r('a')}${change('ins', 1, r('b'))}${change('ins', 3, change('del', 2, deleted))}${change('moveFrom', 4, r('d'))}`));
});

test('dates that never were are left out, for Word would refuse the file', () => {
  const document = documentOf(p(`<w:ins w:id="0" w:author="A" w:date="1900-00-00T28:01:00Z">${r('a')}</w:ins>`));
  expect(inlines(document.body)[0]!.props).toEqual({ inserted: { author: 'A' } });
});

test('content controls around blocks and in lines', () => {
  const control = (id: number, content: string): string => `<w:sdt><w:sdtPr><w:alias w:val="Name"/><w:id w:val="${id}"/><w:text/></w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;
  const document = same(`${p(control(12, r('a')))}${control(13, p(r('b')))}${p('')}`);
  expect(shapes(document)).toBe('[controlStart]a[controlEnd]|<controlStart>|b|<controlEnd>|');
  expect(embedOf(document, 'controlStart')).toEqual({ type: 'controlStart', kind: 'text', alias: 'Name', id: '12' });
});

test('the first control to close keeps a shared ID without taking another control’s number', () => {
  const control = (id: string, content = r('text')) =>
    `<w:sdt><w:sdtPr><w:id w:val="${id}"/></w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;
  const doc = documentOf(p(control('7', control('07')) + control('1') + control('4294967295') + control('-1') + control('0')));
  const saved = bodyOf(doc);
  expect([...saved.matchAll(/<w:id w:val="(-?\d+)"/g)].map((match) => Number(match[1]))).toEqual([2, 7, 1, -1, 3, 4]);
  expect(bodyOf(doc)).toBe(saved);
  expect(bodyOf(documentOf(saved))).toBe(saved);
});

test('row and cell control IDs are claimed in the same order as nested text, across parts', () => {
  const control = (id: number, content: string) =>
    '<w:sdt><w:sdtPr><w:id w:val="' + id + '"/></w:sdtPr><w:sdtContent>' + content + '</w:sdtContent></w:sdt>';
  const row = (n: number, cell: number, inner: number) => control(n, '<w:tr>' + control(cell, '<w:tc>' + p(control(inner, r('x'))) + '</w:tc>') + '</w:tr>');
  const doc = documentOf('<w:tbl>' + row(7, 7, 7) + row(1, 2, 7) + '</w:tbl><w:p/>'
    + '<w:sectPr><w:headerReference w:type="default" r:id="header"/></w:sectPr>',
    { header: '<w:hdr>' + p(control(3, r('header'))) + '</w:hdr>' });
  const saved = bodyOf(doc);
  expect([...saved.matchAll(/<w:id w:val="(-?\d+)"/g)].map((m) => Number(m[1]))).toEqual([5, 4, 7, 1, 2, 6]);
  expect(partOf(doc, '/word/header.xml')).toContain('<w:id w:val="3"/>');
  expect(bodyOf(readPackage(written(doc)))).toBe(saved);
});

test('empty control references and negative tab indices drop out while valid ones survive', () => {
  const control = (props: string) =>
    `<w:sdt>${props ? `<w:sdtPr>${props}</w:sdtPr>` : '<w:sdtPr/>'}<w:sdtContent>${r('item')}</w:sdtContent></w:sdt>`;
  const valid = '<w:placeholder><w:docPart w:val="Name"/></w:placeholder><w:tabIndex w:val="2"/>';
  expect(bodyOf(documentOf(p(control('<w:placeholder/><w:tabIndex w:val="-1"/>') + control(valid)))))
    .toBe(p(control('') + control(valid)));
});

test('Word keeps the last page number gallery and a valueless unique flag (tdf#91095)', () => {
  const gallery = (name: string) => `<w:docPartGallery w:val="${name}"/><w:docPartUnique w:val=""/>`;
  const body = p(`<w:sdt><w:sdtPr><w:docPartObj>${gallery('bottom')}${gallery('top')}</w:docPartObj></w:sdtPr><w:sdtContent>${r('1')}</w:sdtContent></w:sdt>`);
  const saved = bodyOf(documentOf(body));
  expect(saved).toContain('<w:docPartObj><w:docPartGallery w:val="top"/><w:docPartUnique/></w:docPartObj>');
  expect(bodyOf(documentOf(saved))).toBe(saved);
});

// Word 2021 says that a file is corrupted in which it is otherwise.
test('a control with more in it than its kind allows is one for rich text', () => {
  const control = (kind: string, content: string): string => `<w:sdt><w:sdtPr><w:id w:val="12"/>${kind}</w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`, inLine = (kind: string, content: string): string => bodyOf(documentOf(p(control(kind, content))));
  const text = '<w:text/>', check = '<w14:checkbox><w14:checked w14:val="1"/></w14:checkbox>', symbol = '<w:r><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>', page = `${char('begin')}${code('PAGE')}${char('separate')}${r('1')}${char('end')}`;
  const math = (content: string): string => `<m:oMath>${content}</m:oMath>`, letter = '<m:r><m:t>x</m:t></m:r>', shape = '<w:r><w:pict><v:rect style="width:50pt;height:20pt"/></w:pict></w:r>';
  for (const content of [page, control('', r('a')), symbol, shape, math(`<m:rad><m:e>${letter}</m:e></m:rad>`)]) expect(inLine(text, content)).not.toContain(`${text}</w:sdtPr>`);
  for (const content of [r('a'), '', math(letter)]) expect(inLine(text, content)).toContain(text);
  for (const content of [symbol, page]) expect(inLine(check, content)).toContain('w14:checkbox');
  expect(inLine(check, shape)).not.toContain('w14:checkbox');
  expect(inLine('<w:picture/>', r('a'))).toBe(p(control('', r('a'))));
  expect(bodyOf(documentOf(control(text, p(r('a')))))).toContain(text);
  expect(bodyOf(documentOf(control(text, p(r('a')) + p(r('b')))))).not.toContain(text);
});

test('parts of the preview of Office 2013 get the address that its elements have since', () => {
  const file = fileOf('<w:p/>'), draft = 'http://schemas.microsoft.com/office/word/2010/11/wordml';
  file.set('/word/people.xml', 'application/people+xml', `<w15:people xmlns:w15="${draft}"/>`);
  file.relate(MAIN, 'people', '/word/people.xml');
  expect(partOf(readPackage(file), '/word/people.xml')).toBe('<w15:people/>');
  expect(new TextDecoder().decode(written(readPackage(file)).data('/word/people.xml'))).toContain('word/2012/wordml');
});

test('a control that shows something else is for plain text to Word, or shows it no more', () => {
  const bound = (kind: string, content: string, name = 'w:dataBinding'): string =>
    bodyOf(documentOf(p(`<w:sdt><w:sdtPr><w:id w:val="12"/><${name} w:xpath="/a[1]" w:storeItemID="{1}"/>${kind}</w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`)));
  const link = '<w:hyperlink w:anchor="a"><w:r><w:t>a</w:t></w:r></w:hyperlink>', inner = `<w:sdt><w:sdtPr><w:id w:val="13"/></w:sdtPr><w:sdtContent>${r('a')}</w:sdtContent></w:sdt>`;
  for (const kind of ['', '<w:text/>']) {
    expect(bound(kind, r('a'))).toContain('w:dataBinding');
    for (const content of [link, inner]) expect(bound(kind, content)).not.toMatch(/w:dataBinding|w:text\//);
  }
  expect(bound('', inner, 'w15:dataBinding')).toContain('w15:dataBinding');
});

test('a comment that is in the text twice is referred to once', () => {
  const again = bodyOf({ ...createDocument(['a', 'b'].map((text) => paragraph([{ embed: { type: 'commentStart', id: 'c' } as Embed, props: {} }, { text, props: {} }, { embed: { type: 'commentEnd', id: 'c' } as Embed, props: {} }]))), comments: { c: { author: 'A', content: richText('said') } } });
  expect(['w:commentRangeStart', 'w:commentRangeEnd', 'w:commentReference'].map((name) => again.split(`<${name} `).length - 1)).toEqual([1, 1, 1]);
});

test('a control that has lost its other half is not written', () => {
  const document = documentOf(p(r('a')));
  const text = { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'controlEnd' }, props: {} }, { text: 'a', props: {} }, { embed: { type: 'controlStart', kind: 'text' }, props: {} }, { embed: { type: 'fieldEnd' }, props: {} }] }] } as RichText;
  expect(bodyOf({ ...document, body: text })).toBe(p(r('a')));
});

test('math, in the line and on lines of its own', () => {
  const math = (text: string): string => `<m:oMath><m:r><m:t>${text}</m:t></m:r></m:oMath>`;
  const document = same(p(`${math('a')}<m:oMathPara><m:oMathParaPr><m:jc m:val="left"/></m:oMathParaPr>${math('b')}${math('c')}</m:oMathPara>`));
  expect(inlines(document.body)).toHaveLength(3);
  expect(inlines(document.body)[1]!.embed).toMatchObject({ type: 'math', display: 'left' });
});

test('equations accept Word color names and ignore malformed overrides even on operators', () => {
  const math = (color: string) => '<m:oMath><m:rad><m:radPr><m:ctrlPr><w:rPr>' + color
    + '<w:sz w:val="24"/></w:rPr></m:ctrlPr></m:radPr><m:deg/><m:e><m:r><m:t>x</m:t></m:r></m:e></m:rad></m:oMath>';
  const ink = (value: string) => '<w:color w:val="' + value + '"/>';
  const row = (a: string, b: string, c: string) => p(math(a) + '<m:oMathPara><m:oMathParaPr><m:jc m:val="left"/></m:oMathParaPr>'
    + math(b) + math(c) + '</m:oMathPara>');
  const doc = documentOf(row(ink('FF000G'), ink('red'), ink('#ff00ff')));
  expect(bodyOf(doc)).toBe(row('', ink('FF0000'), ink('FF00FF')));
  const theme = '<w:color w:val="1cE003" w:themeColor="accent2" w:themeTint="20"/>';
  same(row(ink('auto'), ink('000000'), theme), { theme: '<a:theme name="Office"><a:themeElements/></a:theme>' });
});

test('phonetic guides', () => {
  const ruby = '<w:ruby><w:rubyPr><w:rubyAlign w:val="center"/><w:hps w:val="10"/><w:hpsRaise w:val="18"/><w:hpsBaseText w:val="21"/><w:lid w:val="ja-JP"/></w:rubyPr>'
    + `<w:rt>${r('a')}</w:rt><w:rubyBase>${r('b')}</w:rubyBase></w:ruby>`;
  expect(embedOf(same(p(`<w:r>${ruby}</w:r>`)), 'ruby')).toMatchObject({ align: 'center', size: 5, raise: 9, baseSize: 10.5, language: 'ja-JP' });
});

// ---- tables ----

const cell = (content: string, props = ''): string => `<w:tc>${props && `<w:tcPr>${props}</w:tcPr>`}${content}</w:tc>`;
const table = (rows: string, columns = 2): string => `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="1000"/>'.repeat(columns)}</w:tblGrid>${rows}</w:tbl>`;

test('a previous table grid can have a different number of columns and has its own revision id', () => {
  // LibreOffice testTrackChangesInsertedTableCell.docx
  const grid = (widths: number[]) => widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const before = grid([3117, 75, 3117, 75, 3117, 75]), now = grid([3117, 3118, 3115]);
  const props = '<w:tblPr><w:tblPrChange w:id="1" w:author="Adam"><w:tblPr/></w:tblPrChange></w:tblPr>';
  const document = documentOf(`<w:tbl>${props}<w:tblGrid>${now}<w:tblGridChange w:id="2"><w:tblGrid>${before}</w:tblGrid></w:tblGridChange></w:tblGrid><w:tr>${cell(p('')).repeat(3)}</w:tr></w:tbl>`);
  const table = document.body.blocks[0] as Table, xml = bodyOf(document);
  expect(table.columns).toEqual([155.85, 155.9, 155.75]);
  expect(table.previousColumns).toEqual([155.85, 3.75, 155.85, 3.75, 155.85, 3.75]);
  expect(xml).toContain(`<w:tblGrid>${before}</w:tblGrid></w:tblGridChange>`);
  expect(new Set([...xml.matchAll(/<w:tbl(?:Pr|Grid)Change w:id="(\d+)"/g)].map((match) => match[1])).size).toBe(2);
  expect(readPackage(written(document)).body.blocks[0]).toEqual(table);
});

test('tables, with controls around rows and cells', () => {
  const control = (content: string): string => `<w:sdt><w:sdtPr/><w:sdtContent>${content}</w:sdtContent></w:sdt>`;
  const document = same(`${table(`${control(`<w:tr>${cell(p(r('a')))}${control(cell(p(r('b'))))}</w:tr>`)}<w:tr>${cell(p(''), '<w:gridSpan w:val="2"/>')}</w:tr>`)}${p('')}`);
  const { columns, rows } = document.body.blocks[0] as unknown as Table;
  expect(columns).toEqual([50, 50]);
  expect(rows[0]!.props.controls).toEqual({ start: [{ type: 'controlStart', kind: 'richText' }], end: 1 });
  expect(rows[0]!.cells[1]!.props.controls).toEqual({ start: [{ type: 'controlStart', kind: 'richText' }], end: 1 });
  expect(rows[1]!.cells[0]!.props).toEqual({ span: 2 });
});

test('cells merged the old way become one', () => {
  const document = documentOf(table(`<w:tr>${cell(p(r('a')), '<w:hMerge w:val="restart"/>')}${cell(p(''), '<w:hMerge/>')}</w:tr>`));
  expect((document.body.blocks[0] as unknown as Table).rows[0]!.cells).toHaveLength(1);
  expect(bodyOf(document)).toBe(`${table(`<w:tr>${cell(p(r('a')), '<w:gridSpan w:val="2"/>')}</w:tr>`)}<w:p/>`);
});

test('w:hMerge uses the last cell’s end border, even when the first had one', () => {
  const first = cell(p(''), '<w:hMerge w:val="restart"/><w:tcBorders><w:right w:val="single" w:sz="6"/></w:tcBorders>');
  const merged = (line: string) => documentOf(table('<w:tr>' + first + cell(p(''), '<w:hMerge/>' + line) + '</w:tr>'));
  const saved = bodyOf(merged('<w:tcBorders><w:right w:val="double" w:sz="12"/></w:tcBorders>'));
  expect(saved).toMatch(/<w:gridSpan w:val="2"\/>.*<w:right w:val="double" w:sz="12"/);
  expect(bodyOf(merged(''))).not.toContain('tcBorders');
});

test('every cell and every text ends with a paragraph', () => {
  const document = documentOf(table(`<w:tr>${cell(table(`<w:tr>${cell('')}</w:tr>`, 1))}</w:tr>`, 1));
  expect(bodyOf(document)).toBe(`${table(`<w:tr>${cell(`${table(`<w:tr>${cell('<w:p/>')}</w:tr>`, 1)}<w:p/>`)}</w:tr>`, 1)}<w:p/>`);
});

test('a bookmark ending after the last paragraph inside a control needs no extra paragraph on saving', () => {
  const marked = p('<w:bookmarkStart w:id="1" w:name="a"/>' + r('a')) + '<w:bookmarkEnd w:id="1"/>';
  const control = `<w:sdt><w:sdtPr/><w:sdtContent>${marked}</w:sdtContent></w:sdt>`;
  same(control);
  same(table(`<w:tr>${cell(control)}</w:tr>`, 1) + '<w:p/>');
});

test('markers between rows and cells go on into the next cell', () => {
  const document = documentOf(`${table(`<w:bookmarkStart w:id="1" w:name="a"/><w:tr>${cell(p(r('x')))}<w:bookmarkEnd w:id="1"/>${cell(p(r('y')))}</w:tr>`)}${p(r('z'))}`);
  const [{ cells }] = (document.body.blocks[0] as unknown as Table).rows as [Table['rows'][0]];
  expect(cells.map(({ content }) => outline({ body: content }))).toEqual(['[bookmarkStart]x', '[bookmarkEnd]y']);
});

// ---- notes and comments ----

test('floating table positions are inactive in text boxes and notes but retained for writing', () => {
  const position = '<w:tblpPr w:vertAnchor="text" w:tblpX="301"/><w:tblOverlap w:val="never"/>';
  const table = `<w:tbl><w:tblPr>${position.replace('<w:tblpPr ', '<w:tblpPr w:tblpXSpec="" w:tblpYSpec="" ')}</w:tblPr><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`;
  const box = `<w:pict><v:rect id="r" style="width:100pt;height:50pt"><v:textbox><w:txbxContent>${table}<w:p/></w:txbxContent></v:textbox></v:rect></w:pict>`;
  const reference = '<w:r><w:footnoteReference w:id="5"/></w:r>';
  const document = documentOf(p(`<w:r>${box}</w:r>${reference}`) + table, {
    footnotes: `<w:footnotes><w:footnote w:id="5">${table}<w:p/></w:footnote></w:footnotes>`,
  });
  const drawing = embedOf(document, 'drawing').drawing;
  const inside = drawing.type === 'shape' ? drawing.text?.blocks[0] as Table : undefined;
  expect(inside?.type).toBe('table');
  expect(inside!.props.floating).toBeUndefined();
  const note = inlines(document.body)[1]!.embed as Note;
  expect((note.content.blocks[0] as Table).props.floating).toBeUndefined();
  expect((document.body.blocks[1] as Table).props.floating).toMatchObject({ x: { offset: 15 }, overlap: false });
  expect(bodyOf(document)).toContain(position);
  expect(partOf(document, '/word/footnotes.xml')).toContain(position);
});

const NOTES = `<w:footnotes><w:footnote w:type="separator" w:id="-1">${p('<w:r><w:separator/></w:r>')}</w:footnote><w:footnote w:id="5">${p(`<w:r><w:footnoteRef/></w:r>${r('one')}`)}</w:footnote><w:footnote w:id="9">${p(r('two'))}</w:footnote></w:footnotes>`;

test('notes are where they are referred to, and get their numbers in that order', () => {
  const document = documentOf(p(`<w:r><w:footnoteReference w:id="9"/></w:r><w:r><w:footnoteReference w:customMarkFollows="1" w:id="5"/><w:t>*</w:t></w:r>`), { footnotes: NOTES });
  expect(inlines(document.body)).toEqual([
    { embed: { type: 'footnote', content: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'two', props: {} }] }] } }, props: {} },
    { embed: { type: 'footnote', mark: '*', content: { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'noteMark' }, props: {} }, { text: 'one', props: {} }] }] } }, props: {} },
  ]);
  expect(bodyOf(document)).toBe(p('<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:footnoteReference w:customMarkFollows="1" w:id="2"/><w:t>*</w:t></w:r>'));
  expect(partOf(document, '/word/footnotes.xml')).toMatch(/w:type="separator" w:id="-1".*w:id="1">.*two.*w:id="2">.*<w:footnoteRef\/>/s);
  expect(partOf(document, '/word/settings.xml')).toContain('<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>');
});

test('Word repair keeps an empty note for a missing ID so later notes keep their numbers (tdf#153255)', () => {
  const body = p([5, 77, 9].map((id) => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`).join(''));
  const document = documentOf(body, { footnotes: NOTES });
  expect(outline(document)).toBe('[footnote][footnote][footnote]');
  expect(bodyOf(document)).toContain('<w:footnoteReference w:id="3"/>');
  expect(partOf(document, '/word/footnotes.xml')).toMatch(/w:id="1">.*one.*w:id="2"><w:p\/><w:p\/><\/w:footnote>.*w:id="3">.*two/s);
});

test('Word repair gives repeated references separate blank notes when both parts are missing', () => {
  const document = documentOf(p('<w:r><w:footnoteReference w:id="1"/></w:r>' + '<w:r><w:endnoteReference w:id="3"/></w:r>'.repeat(2)));
  expect(outline(document)).toBe('[footnote][endnote][endnote]');
  expect(partOf(document, '/word/footnotes.xml')).toContain('<w:footnote w:id="1"><w:p/><w:p/></w:footnote>');
  const endnotes = partOf(document, '/word/endnotes.xml');
  for (const id of [1, 2]) expect(endnotes).toContain(`<w:endnote w:id="${id}"><w:p/><w:p/></w:endnote>`);
});

test('Word matches decimal note IDs and takes duplicate definitions once each in XML order', () => {
  const body = p(['+1', '01', '1'].map((id) => `<w:r><w:endnoteReference w:id="${id}"/></w:r>`).join(''));
  const endnotes = `<w:endnotes><w:endnote w:id="01">${p(r('first'))}</w:endnote><w:endnote w:id="1">${p(r('next'))}</w:endnote></w:endnotes>`;
  const document = documentOf(body, { endnotes });
  expect(partOf(document, '/word/endnotes.xml')).toMatch(/w:id="1">.*first.*w:id="2">.*next.*w:id="3"><w:p\/><w:p\/>/s);
});

test('a missing note ID matches zero, even for a separator with its own text', () => {
  const body = p('<w:r><w:footnoteReference/></w:r>');
  const footnotes = `<w:footnotes><w:footnote w:type="continuationSeparator" w:id="-0">${p(r('continued'))}</w:footnote></w:footnotes>`;
  const document = documentOf(body, { footnotes });
  expect(partOf(document, '/word/footnotes.xml')).toMatch(/w:type="continuationSeparator".*continued.*w:id="1">.*continued/s);
});

test('what a note within a note or in a comment says stands in brackets there, for Word knows none', () => {
  const note = (...content: readonly Inline[]): Inline => ({ embed: { type: 'footnote', content: { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'noteMark' }, props: {} }, ...content] }] } }, props: { style: 'FootnoteReference' } }) as Inline;
  const text = (words: string): Inline => ({ text: words, props: {} }), document = documentOf(p(r('x')));
  const outer = note(text('one'), note(text(' two'), note(text('three'))));
  const written = partOf({ ...document, body: { blocks: [{ type: 'paragraph', props: {}, content: [text('x'), outer] }] } }, '/word/footnotes.xml');
  expect(written.match(/<w:t[ >].*?<\/w:t>/g)).toEqual(['<w:t>one</w:t>', '<w:t xml:space="preserve"> [two [three]]</w:t>']);
  expect(written).not.toMatch(/footnoteReference|<w:rStyle/);
});

test('and so does what a note in a text box says, but not one beside the box', () => {
  const note = (words: string): Inline => ({ embed: { type: 'footnote', content: { blocks: [paragraph(words)] } } as WordEmbed, props: {} });
  const box = { type: 'drawing', drawing: { type: 'shape', id: '1', name: 'Box', textBox: true, frame: { x: 0, y: 0, width: 100, height: 50 }, text: { blocks: [paragraph([run('in it'), note('inside')])] } } };
  const document = createDocument({ blocks: [paragraph([run('x'), embedded(box as unknown as WordEmbed), note('beside'), note('after')])] }), body = bodyOf(document);
  expect(body.match(/<w:t[ >][^<]*<\/w:t>|<w:footnoteReference|<w:txbxContent>|<\/w:txbxContent>/g)).toEqual([
    '<w:t>x</w:t>', '<w:txbxContent>', '<w:t>in it</w:t>', '<w:t xml:space="preserve"> [inside]</w:t>', '</w:txbxContent>', '<w:footnoteReference', '<w:footnoteReference',
  ]);
  expect(partOf(document, '/word/footnotes.xml')).toMatch(/beside.*after/s);
  expect(partOf(document, '/word/footnotes.xml')).not.toContain('inside');
});

// Word 2021 ends when it opens a document with one.
test('no shape in a text box or a note has text: the words are beside it', () => {
  const inline = (embed: object): Inline => ({ embed: embed as WordEmbed, props: {} }), frame = { x: 0, y: 0, width: 100, height: 50 };
  const shape = (id: string, words: Inline[], more = {}): Inline => inline({ type: 'drawing', drawing: { type: 'shape', id, name: 'S', frame, text: { blocks: [paragraph(words), paragraph('and')] }, ...more } });
  const star = shape('2', [run('b', { bold: true })], { geometry: { preset: 'star5' } }), box = shape('3', [run('c'), shape('4', [run('d')])], { textBox: true });
  const said = (text: string): string[] => text.match(/<w:t[ >][^<]*<\/w:t>|<w:b\/>|<w:br\/>|prst="\w+"|<w:txbxContent>|<\/w:txbxContent>/g) ?? [];
  const inner = ['prst="star5"', '<w:b/>', '<w:t>b</w:t>', '<w:br/>', '<w:t>and</w:t>', '<w:br/>', '<w:t>c</w:t>', 'prst="rect"', '<w:t>d</w:t>', '<w:br/>', '<w:t>and</w:t>', '<w:br/>', '<w:br/>', '<w:t>and</w:t>', '<w:br/>'];
  const document = createDocument({ blocks: [paragraph([shape('1', [run('a'), star, box], { textBox: true }), inline({ type: 'footnote', content: { blocks: [paragraph([star, box])] } })])] });
  expect(said(bodyOf(document))).toEqual(['prst="rect"', '<w:txbxContent>', '<w:t>a</w:t>', ...inner, '<w:t>and</w:t>', '</w:txbxContent>']);
  expect(said(partOf(document, '/word/footnotes.xml'))).toEqual(inner);
});

test('comments, with who answers whom', () => {
  const comment = (id: number, paragraph: string, text: string): string => `<w:comment w:id="${id}" w:author="A" w:initials="a"><w:p w14:paraId="${paragraph}">${r(text)}</w:p></w:comment>`;
  const extended = '<w15:commentsEx><w15:commentEx w15:paraId="00000001" w15:done="1"/><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001" w15:done="0"/></w15:commentsEx>';
  const reference = (id: number): string => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
  const body = p(`<w:commentRangeStart w:id="3"/>${r('x')}<w:commentRangeEnd w:id="3"/>${reference(3)}${reference(4)}`);
  const document = documentOf(body, { comments: `<w:comments>${comment(3, '00000001', 'why')}${comment(4, '00000002', 'so')}</w:comments>`, commentsExtended: extended });
  expect(outline(document)).toBe('[commentStart]x[commentEnd][commentEnd]');
  expect(document.comments['3']).toMatchObject({ author: 'A', initials: 'a', resolved: true });
  expect(document.comments['4']).toMatchObject({ parent: '3' });
  expect(bodyOf(document)).toBe(body);
  expect(partOf(document, '/word/commentsExtended.xml')).toMatch(/w15:paraId="10000001" w15:done="1".*w15:paraId="10001001" w15:paraIdParent="10000001" w15:done="0"/);
});

test('comments whose text is gone are not written, but answers without a place of their own are', () => {
  const said = (id: string, parent?: string) => ({ author: id, content: { blocks: [paragraph(id)] }, ...(parent && { parent }) }), comments = { a: said('a'), b: said('b', 'a'), c: said('c'), d: said('d', 'c') };
  const document = createDocument({ blocks: [paragraph([embedded({ type: 'commentStart', id: 'a' } as WordEmbed), run('x'), embedded({ type: 'commentEnd', id: 'a' } as WordEmbed)])] }, { comments });
  expect([...partOf(document, '/word/comments.xml').matchAll(/w:author="(.)"/g)].map(([, author]) => author)).toEqual(['a', 'b']);
});

test('text with a direction set by hand', () => {
  const said = (inner: string): string => plainText(documentOf(p(`<w:dir w:val="rtl">${inner}</w:dir>`)).body);
  expect(said(r('a'))).toBe('\u202ba\u202c');
  expect(said(r('a\u202c'))).toBe('\u202ba\u202c'); // as Word writes it
  expect(said(`<w:bdo w:val="ltr">${r('a\u202c')}</w:bdo>${r('b')}`)).toBe('\u202b\u202da\u202cb\u202c');
});

// ---- drawings and what is not known ----

const picture = (inner: string): string => `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="127000" cy="254000"/><wp:docPr id="1" name="P"/>${inner}</wp:inline></w:drawing>`;
const graphic = '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="P"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="image1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="254000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>';

test('pictures in the line', () => {
  const document = documentOf(p(`<w:r>${picture(graphic)}</w:r>`), { image1: new Uint8Array([1, 2, 3]) });
  const { drawing, anchor } = embedOf(document, 'drawing') as InlineDrawing;
  expect(anchor).toBeUndefined();
  expect(drawing).toMatchObject({ type: 'picture', name: 'P', frame: { width: 10, height: 20 } });
  expect(document.media['image1.png']!.data).toEqual(new Uint8Array([1, 2, 3]));
  expect(embedOf(documentOf(bodyOf(document), { rId1: new Uint8Array([1, 2, 3]) }), 'drawing')).toMatchObject({ drawing: { frame: { width: 10, height: 20 } } });
});

test('the version that is understood is taken, and the one that is not is kept beside its fallback', () => {
  const choice = (requires: string): string => p(`<w:r><mc:AlternateContent><mc:Choice Requires="${requires}">${picture('<a:graphic><a:graphicData uri="new"/></a:graphic>')}</mc:Choice><mc:Fallback>${picture(graphic)}</mc:Fallback></mc:AlternateContent></w:r>`);
  const document = documentOf(choice('am3d'), { image1: new Uint8Array([1]) });
  expect(embedOf(document, 'drawing')).toMatchObject({ alternative: {}, drawing: { type: 'picture' } });
  expect(bodyOf(document)).toMatch(/<mc:Choice Requires="am3d"><w:drawing>.*uri="new".*<mc:Fallback><w:drawing>.*<pic:pic>/);
  expect(bodyOf(apply(document, { path: ['body', 0, 'drawing', 'frame', 'width'], set: 50 }))).not.toContain('mc:Choice'); // it would show what was before
  const inBox = '<w:pict><v:rect id="r" style="width:10pt;height:5pt"><v:textbox><w:txbxContent><w:p><w:r><w:t>old</w:t></w:r></w:p></w:txbxContent></v:textbox></v:rect></w:pict>';
  const written = documentOf(p(`<w:r><mc:AlternateContent><mc:Choice Requires="new"><w:drawing>old</w:drawing></mc:Choice><mc:Fallback>${inBox}</mc:Fallback></mc:AlternateContent></w:r>`));
  expect(bodyOf(written)).toContain('mc:Choice');
  expect(bodyOf(apply(written, { path: ['body', 0, 'drawing', 'text'], delta: [{ insert: 'Not so ' }] }))).not.toContain('mc:Choice');
  const twofold = choice('am3d').replace('<mc:Fallback>', '<mc:Fallback><mc:AlternateContent><mc:Choice Requires="wps">').replace('</mc:Fallback>', '</mc:Choice></mc:AlternateContent></mc:Fallback>');
  expect(embedOf(documentOf(twofold, { image1: new Uint8Array([1]) }), 'drawing')).toMatchObject({ alternative: {}, drawing: { type: 'picture' } });
});

test('boxes that share a text have a number for it, without which Word opens nothing', () => {
  const box = (id: string, flow: string, part: number): Inline => embedded({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 50, height: 20 }, geometry: { preset: 'rect' }, textFlow: { id: flow, part }, ...(part === 0 && { text: { blocks: [paragraph('in it')] } }) } } as WordEmbed, {});
  const document = createDocument({ blocks: [paragraph([box('1', 'text0', 0), box('2', 'text0', 1), box('3', 'header0', 0), box('4', 'header0', 1)])] });
  expect([...bodyOf(document).matchAll(/<wps:(txbx|linkedTxbx) id="([^"]*)"/g)].map(([, name, id]) => [name, id])).toEqual([['txbx', '1'], ['linkedTxbx', '1'], ['txbx', '2'], ['linkedTxbx', '2']]);
});

test('shapes of strict files, which have other names there', () => {
  const file = fileOf(p(`<w:r><w:drawing><wp:inline><wp:extent cx="127000" cy="127000"/><wp:docPr id="1" name="S"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
    <wp:wsp><wp:cNvSpPr txBox="1"/><wp:spPr/><wp:txbx><wne:txbxContent>${p(r('in it'))}</wne:txbxContent></wp:txbx><wp:bodyPr/></wp:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`)), main = '/word/document.xml';
  const root = file.xml(main)!;
  file.set(main, file.type(main), { ...root, attributes: { ...root.attributes, 'w:conformance': 'strict' } });
  const document = readPackage(file);
  expect(embedOf(document, 'drawing')).toMatchObject({ drawing: { type: 'shape', textBox: true, text: { blocks: [{ content: [{ text: 'in it' }] }] } } });
  expect(bodyOf(document)).toMatch(/<wps:wsp>.*<w:txbxContent>/);
});

test('a place in percent has one in points with it, for others', () => {
  const at = '<mc:AlternateContent><mc:Choice Requires="wp14"><wp:positionH relativeFrom="page"><wp14:pctPosHOffset>50000</wp14:pctPosHOffset></wp:positionH></mc:Choice><mc:Fallback><wp:positionH relativeFrom="page"><wp:posOffset>127000</wp:posOffset></wp:positionH></mc:Fallback></mc:AlternateContent>';
  const document = documentOf(p(`<w:r>${picture(graphic).replace('<wp:inline', '<wp:anchor').replace('</wp:inline>', '</wp:anchor>').replace('<wp:extent', `${at}<wp:extent`)}</w:r>`), { image1: new Uint8Array([1]) });
  expect(embedOf(document, 'drawing')).toMatchObject({ anchor: { x: { relativeTo: 'page', percent: 0.5, offset: 10 } } });
  // Some have both within the one position, which Word reads as well (word-floats.docx F39).
  const inside = '<wp:positionH relativeFrom="page"><mc:AlternateContent><mc:Choice Requires="wp14"><wp14:pctPosHOffset>50000</wp14:pctPosHOffset></mc:Choice><mc:Fallback><wp:posOffset>127000</wp:posOffset></mc:Fallback></mc:AlternateContent></wp:positionH>';
  const other = documentOf(p(`<w:r>${picture(graphic).replace('<wp:inline', '<wp:anchor').replace('</wp:inline>', '</wp:anchor>').replace('<wp:extent', `${inside}<wp:extent`)}</w:r>`), { image1: new Uint8Array([1]) });
  expect(embedOf(other, 'drawing')).toMatchObject({ anchor: { x: { relativeTo: 'page', percent: 0.5, offset: 10 } } });
  expect(bodyOf(document)).toContain(at);
});

test('ink stays ink, with its picture for older versions', () => {
  const ink = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="127000" cy="254000"/><wp:docPr id="1" name="Ink 1"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingInk">
    <w14:contentPart r:id="customXml"><w14:nvContentPartPr><w14:cNvContentPartPr/></w14:nvContentPartPr><w14:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="254000"/></w14:xfrm></w14:contentPart></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const document = documentOf(p(`<w:r><mc:AlternateContent><mc:Choice Requires="wpi">${ink}</mc:Choice><mc:Fallback>${picture(graphic)}</mc:Fallback></mc:AlternateContent></w:r>`), { image1: new Uint8Array([1]), customXml: '<w:ink/>' });
  expect(embedOf(document, 'drawing')).toMatchObject({ drawing: { type: 'ink', name: 'Ink 1', image: { type: 'image' } } });
  expect(bodyOf(document)).toMatch(/<mc:Choice Requires="wpi"><w:drawing>.*<w14:contentPart r:id="rId\d+">.*<w14:xfrm>.*<mc:Fallback><w:drawing>.*<pic:pic>/);
});

test("ink's picture for older versions may be larger than the ink, and stays so", () => { // Word leaves room for the width of the pen
  const ink = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="127000" cy="254000"/><wp:docPr id="1" name="Ink 1"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingInk">
    <w14:contentPart r:id="customXml"><w14:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="254000"/></w14:xfrm></w14:contentPart></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const larger = '<w:pict><v:shape id="Ink 1" style="width:20pt;height:24pt"><v:imagedata r:id="image1"/></v:shape></w:pict>';
  const document = documentOf(p(`<w:r><mc:AlternateContent><mc:Choice Requires="wpi">${ink}</mc:Choice><mc:Fallback>${larger}</mc:Fallback></mc:AlternateContent></w:r>`), { image1: new Uint8Array([1]), customXml: '<w:ink/>' });
  expect(embedOf(document, 'drawing')).toMatchObject({ drawing: { type: 'ink', frame: { width: 10, height: 20 }, image: { stretch: { left: -0.5, right: -0.5, top: expect.closeTo(-0.1), bottom: expect.closeTo(-0.1) } } } });
});

test('a chart that older programs do not know keeps its picture for them until it is changed', () => {
  const inline = '<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="127000" cy="254000"/><wp:docPr id="1" name="Chart 1"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex" r:id="chartEx"/></a:graphicData></a:graphic></wp:inline></w:drawing>';
  const chartEx = '<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart><cx:plotArea><cx:plotAreaRegion><cx:series layoutId="funnel"/></cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>';
  const document = documentOf(p(`<w:r><mc:AlternateContent><mc:Choice Requires="cx2">${inline}</mc:Choice><mc:Fallback>${picture(graphic)}</mc:Fallback></mc:AlternateContent></w:r>`), { image1: new Uint8Array([1]), chartEx });
  const embed = embedOf(document, 'drawing'), { drawing } = embed;
  if (drawing.type !== 'chart') throw new Error('no chart');
  expect(bodyOf(document)).toMatch(/<mc:Choice Requires="cx\d"><w:drawing>.*<cx:chart .*<mc:Fallback><w:drawing>.*<pic:pic>/);
  const edited: InlineDrawing = { ...embed, drawing: { ...drawing, chart: { ...drawing.chart, plots: [{ id: '1', type: 'waterfall' }] } } };
  expect(bodyOf({ ...document, body: { blocks: [paragraph([embedded(edited)])] } })).not.toContain('<mc:Fallback>');
});

test('an empty control has a paragraph to write in', () => {
  const document = documentOf(`<w:sdt><w:sdtPr/></w:sdt>${p(r('x'))}`);
  expect(document.body.blocks.map(({ type }) => type)).toEqual(['controlStart', 'paragraph', 'controlEnd', 'paragraph']);
  expect(bodyOf(document)).toContain('<w:sdtContent><w:p/></w:sdtContent>');
});

test('whole files put into the text stay with it', () => {
  const file = documentOf(`<w:altChunk r:id="aFChunk"/>${p(r('x'))}`, { aFChunk: '<w:x/>' });
  expect(shapes(file)).toBe('<raw>|x');
  expect(Object.keys(file.kept!.parts)).toEqual(['/word/aFChunk.xml']);
  expect(bodyOf(file)).toMatch(/^<w:altChunk r:id="rId\d+"\/>/);
});

test('text keeps an eighth of an inch from the sides of what floats if the file does not say how much', () => { // Word 2021, with ten shapes
  const margin = (kind: 'inline' | 'anchor', said: string) => {
    const drawing = picture(graphic).replace(/<wp:inline[^>]*>/, `<wp:${kind} ${said}>`).replace('</wp:inline>', `</wp:${kind}>`);
    return (embedOf(documentOf(p(`<w:r>${drawing}</w:r>`), { image1: new Uint8Array([1]) }), 'drawing') as InlineDrawing).margin;
  };
  expect(margin('anchor', '')).toEqual({ top: 0, right: 9, bottom: 0, left: 9 });
  expect(margin('anchor', 'distL="0" distT="12700"')).toEqual({ top: 1, right: 9, bottom: 0, left: 0 });
  expect([margin('anchor', 'distL="0" distR="0"'), margin('inline', '')]).toEqual([undefined, undefined]);
});

test('a mark that ends after the last paragraph of a content control makes no other paragraph there', () => {
  const cell = (after: string) => documentOf(`<w:tbl><w:tr><w:tc><w:sdt><w:sdtPr/><w:sdtContent><w:bookmarkStart w:id="0" w:name="a"/>${p(r('a'))}${after}</w:sdtContent></w:sdt></w:tc></w:tr></w:tbl>`)
    .body.blocks.flatMap((block) => (block.type === 'table' ? (block as Table).rows[0]!.cells[0]!.content.blocks : [])).map(({ type }) => type);
  expect(cell('<w:bookmarkEnd w:id="0"/>')).toEqual(['controlStart', 'paragraph', 'bookmarkEnd', 'controlEnd']);
  expect(cell('<w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl><w:bookmarkEnd w:id="0"/>').at(-1)).toBe('paragraph');
});
