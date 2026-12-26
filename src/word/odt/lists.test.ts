import { expect, test } from 'vitest';
import { namespaces } from '../../core/package/namespaces.ts';
import { paragraph, type Block, type Embed } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { ListLevel, Note, WordDocument } from '../model.ts';
import { labelsOf } from '../resolve/index.ts';
import { fodt } from './index.ts';
import { readNumberFormat, writeNumberFormat } from './numbers.ts';

const encoder = new TextEncoder(), PREFIXES = ['office', 'style', 'text'].map((prefix) => `xmlns:${prefix}="${namespaces[prefix as keyof typeof namespaces]}"`).join(' ');
const styleNamed = (name: string, suffix: string): string =>
  `<text:list-style style:name="${name}">${[1, 2].map((level) => `<text:list-level-style-number text:level="${level}" style:num-format="1" style:num-suffix="${suffix}" text:display-levels="${level}"/>`).join('')}</text:list-style>`;
const open = async (body: string, styles = ''): Promise<WordDocument> => await fodt.read!(encoder.encode(`<office:document ${PREFIXES} office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text"><office:automatic-styles>${styles}${
  styleNamed('A', ')')}${styleNamed('B', ']')}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document>`)) as WordDocument;
const numbers = (document: WordDocument): readonly string[] => [...labelsOf(document, document.body).paragraphs.values()].map(({ text }) => text);
const again = async (document: WordDocument): Promise<WordDocument> => await fodt.read!(await fodt.write!(document)) as WordDocument;

const list = (items: string, attributes: string): string => `<text:list ${attributes}>${items}</text:list>`;
const item = (inside = '<text:p>a</text:p>', start?: number): string => `<text:list-item${start === undefined ? '' : ` text:start-value="${start}"`}>${inside}</text:list-item>`;
const below = (items: string): string => `<text:list>${items}</text:list>`;

// As LibreOffice has them in its export of text
test('a list goes on after one of another style, with its own looks', async () => {
  const document = await open(list(item() + item(), 'xml:id="a" text:style-name="A"') + list(item(below(item()) ) + item(), 'xml:id="b" text:style-name="B" text:continue-list="a"') + list(item(), 'text:style-name="A" text:continue-list="b"'));
  expect(numbers(document)).toEqual(['1)', '2)', '2.1]', '3]', '4)']);
  expect(numbers(await again(document))).toEqual(['1)', '2)', '2.1]', '3]', '4)']);
});

test('a number set by hand is that of its level only, and none if the item has no text', async () => {
  expect(numbers(await open(list(item() + item(`<text:p>a</text:p>${below(item(undefined, 4))}`) + item(), 'text:style-name="A"')))).toEqual(['1)', '2)', '2.4)', '3)']);
  expect(numbers(await open(list(item() + item(below(item()), 7) + item(), 'text:style-name="A"')))).toEqual(['1)', '1.1)', '2)']);
});

test('a list that begins on a level below has counted the one above', async () => {
  const document = await open(list(item(), 'text:style-name="A"') + list(item(below(item() + item())) + item(), 'text:style-name="A"'));
  expect(numbers(document).slice(-1)).toEqual(['2)']);
});

const level = (text: string, more: Partial<ListLevel> = {}): ListLevel => ({ format: 'decimal', text, start: 1, ...more });
const LISTS = {
  listDefinitions: { d: { type: 'multi', levels: [level('%1.'), level('%1.%2.', { restart: 0 })] } },
  lists: { first: { definition: 'd' }, same: { definition: 'd' }, look: { definition: 'd', overrides: { 0: { level: level('(%1)') } } }, anew: { definition: 'd', overrides: { 0: { start: 1 } } } },
} as const satisfies Partial<WordDocument>;
const at = (id: string, below = 0, more: object = {}): Block => paragraph('a', { list: { id, level: below }, ...more });

test('numbers stay what they are in Word, however the lists share them', async () => {
  const { section } = createDocument(''), end = paragraph('', { list: { id: 'first', level: 0 }, section });
  const cases: readonly (readonly [readonly Block[], readonly string[]])[] = [
    [[at('first'), at('same'), at('look'), at('first')], ['1.', '2.', '(3)', '4.']],
    [[at('first'), at('first'), at('anew'), at('anew'), at('first')], ['1.', '2.', '1.', '2.', '3.']],
    [[at('first'), at('first', 1), at('first'), at('first', 1)], ['1.', '1.1.', '2.', '2.2.']], // the level below goes on
    [[at('first'), end, at('first')], ['1.', '2.']], // what is only the end of a section has none
  ];
  for (const [blocks, expected] of cases) {
    const document = createDocument([...blocks, paragraph('')], LISTS);
    expect([numbers(document), numbers(await again(document))]).toEqual([expected, expected]);
  }
});

test('numbers by an example of them, and lists that only Word knows', async () => {
  const custom = { listDefinitions: { d: { type: 'multi', levels: [level('%1.', { format: 'custom', customFormat: 'α, β, γ, ...' })] } }, lists: { first: { definition: 'd' } } } as const satisfies Partial<WordDocument>;
  expect(numbers(await again(createDocument([at('first'), at('first'), paragraph('')], custom)))).toEqual(['α.', 'β.']);
  expect(numbers(await again(createDocument([at('1'), at('1'), paragraph('')], { lists: {}, listDefinitions: {} })))).toEqual(['1.', '2.']);
});

test('a note counts by itself', async () => {
  const note: Embed = { type: 'footnote', content: { blocks: [at('first'), at('first')] } } as Note, noted = paragraph([{ text: 'a', props: {} }, { embed: note, props: {} }], { list: { id: 'first', level: 0 } });
  const document = await again(createDocument([noted, at('first'), paragraph('')], LISTS)), [first] = document.body.blocks as readonly ReturnType<typeof paragraph>[];
  const content = (first!.content.find(({ embed }) => embed?.type === 'footnote')!.embed as Note).content;
  expect([numbers(document), [...labelsOf(document, content).paragraphs.values()].map(({ text }) => text)]).toEqual([['1.', '2.'], ['1.', '2.']]);
});

test('a level whose numbers are all decimal is one afterwards', async () => {
  const levels: ListLevel[] = [{ format: 'upperRoman', text: 'Article %1.', start: 1 }, { format: 'decimalZero', text: 'Section %1.%2', start: 1, legal: true }];
  const at = (level: number): Block => paragraph('a', { list: { id: '1', level } }), document = { ...createDocument([at(0), at(0), at(1)]), listDefinitions: { d: { levels } }, lists: { 1: { definition: 'd' } } };
  expect(numbers(document)).toEqual(['Article I.', 'Article II.', 'Section 2.01']);
  expect(numbers(await again(document))).toEqual(['Article I.', 'Article II.', 'Section 2.01']);
});

test('percent signs around a number are not taken for the place of one', async () => {
  const levels: ListLevel[] = [{ format: 'decimal', text: '(%)%1[%]', start: 1 }], document = { ...createDocument([paragraph('a', { list: { id: '1', level: 0 } })]), listDefinitions: { d: { levels } }, lists: { 1: { definition: 'd' } } };
  expect(numbers(await again(document))).toEqual(['(%)1[%]']);
});

test('a bullet that only fonts of symbols have is of one if the file names none', async () => {
  const fontOf = async (sign: string, attributes = '', named = ''): Promise<unknown> => {
    const { listDefinitions } = await open(list(item(), 'text:style-name="S"'), `<style:style style:name="T" style:family="text">${named}</style:style><text:list-style style:name="S"><text:list-level-style-bullet text:level="1" text:bullet-char="${sign}" ${attributes}/></text:list-style>`);
    return Object.values(listDefinitions)[0]!.levels[0]!.character?.font;
  };
  expect([await fontOf('\uf0b7'), await fontOf('\uf0b7', 'text:style-name="T"'), await fontOf('•'), await fontOf('\uf0b7', 'text:style-name="T"', '<style:text-properties style:font-name="Wingdings"/>')])
    .toEqual([{ latin: 'Symbol', other: 'Symbol' }, { latin: 'Symbol', other: 'Symbol' }, undefined, undefined]);
});

test('numbers of all kinds are written as Word or LibreOffice has them, and read from both', () => {
  // As Word 2021 writes them, which LibreOffice 26.8 takes for plain numbers or for these. It has shown each as here.
  const word = { japaneseCounting: '一, 二, 三, ...', ideographDigital: '一, 一〇, 一〇〇, ...', koreanLegal: '하나, 둘, 셋, ...', koreanDigital: '일, 일영, 일영영, ...', koreanDigital2: '一, 一零, 一零零, ...', numberInDash: '- 1 -, - 2 -, - 3 -, ...', thaiLetters: 'ก, ข, ค, ...',
    hindiVowels: 'क, ख, ग, ...', hindiConsonants: 'अ, आ, इ, ...', decimalEnclosedParen: '⑴, ⑵, ⑶, ...', hex: '1, A, B, ...' };
  expect(Object.keys(word).map(writeNumberFormat)).toEqual(Object.values(word));
  expect(['1st, 2nd, 3rd, ...', '1st', 'First, Second, Third, ...', '*, †, ‡, ...', 'а, б, в, ...', '일, 이, 삼, ... (ko-x-digital)', '1, 2, 3, ...'].map(readNumberFormat)).toEqual(['ordinal', 'ordinal', 'ordinalText', 'chicago', 'russianLower', 'koreanDigital', 'decimalFullWidth']);
  expect(['ordinal', 'chicago', 'russianLower'].map(writeNumberFormat)).toEqual(['1st', '*, †, ‡, §, **, ††, ...', 'а, б, .., аа, аб, ... (ru)']); // LibreOffice knows only these
});

test('a list that belongs to a list style has its name', async () => {
  const document = createDocument([paragraph('a', { list: { id: 'n', level: 0 } })]), text = new TextDecoder().decode(await fodt.write!({ ...document,
    styles: { ...document.styles, Steps: { type: 'list', name: 'My steps' } }, lists: { n: { definition: 'd' } }, listDefinitions: { d: { type: 'multi', styleLink: 'Steps', levels: [level('%1.')] } } }) as Uint8Array);
  expect(text).toContain('<text:list-style style:name="My_20_steps" style:display-name="My steps">');
});
