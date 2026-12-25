// The styles that Word brings along, by their number (sti), under the names that .docx has for them: the file has them in
// the language of who made it.
const accents = (from: number, to: number, names: readonly string[]): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => names.map((name) => `${name} Accent ${from + i}`)).flat();
const numbered = (name: string, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${name} ${from + i}`);

const LIGHT = ['Light Shading', 'Light List', 'Light Grid', 'Medium Shading 1', 'Medium Shading 2', 'Medium List 1'];
const DARK = ['Medium List 2', 'Medium Grid 1', 'Medium Grid 2', 'Medium Grid 3', 'Dark List', 'Colorful Shading', 'Colorful List', 'Colorful Grid'];

// Those since 2013.
const TABLES = ['1 Light', '2', '3', '4', '5 Dark', '6 Colorful', '7 Colorful'];
const tables = (kind: string): string[] => ['', ...numbered(' Accent', 1, 6)].flatMap((accent) => TABLES.map((table) => `${kind} Table ${table}${accent}`));

export const STYLE_NAMES: readonly string[] = [
  'Normal', ...numbered('heading', 1, 9), ...numbered('index', 1, 9), ...numbered('toc', 1, 9),
  'Normal Indent', 'footnote text', 'annotation text', 'header', 'footer', 'index heading', 'caption', 'table of figures', 'envelope address',
  'envelope return', 'footnote reference', 'annotation reference', 'line number', 'page number', 'endnote reference', 'endnote text',
  'table of authorities', 'macro', 'toa heading', 'List', 'List Bullet', 'List Number', ...numbered('List', 2, 5), ...numbered('List Bullet', 2, 5),
  ...numbered('List Number', 2, 5), 'Title', 'Closing', 'Signature', 'Default Paragraph Font', 'Body Text', 'Body Text Indent', 'List Continue',
  ...numbered('List Continue', 2, 5), 'Message Header', 'Subtitle', 'Salutation', 'Date', 'Body Text First Indent', 'Body Text First Indent 2',
  'Note Heading', 'Body Text 2', 'Body Text 3', 'Body Text Indent 2', 'Body Text Indent 3', 'Block Text', 'Hyperlink', 'FollowedHyperlink', 'Strong',
  'Emphasis', 'Document Map', 'Plain Text', 'E-mail Signature', 'HTML Top of Form', 'HTML Bottom of Form', 'Normal (Web)', 'HTML Acronym',
  'HTML Address', 'HTML Cite', 'HTML Code', 'HTML Definition', 'HTML Keyboard', 'HTML Preformatted', 'HTML Sample', 'HTML Typewriter', 'HTML Variable',
  'Normal Table', 'annotation subject', 'No List', ...numbered('Outline List', 1, 3), ...numbered('Table Simple', 1, 3), ...numbered('Table Classic', 1, 4),
  ...numbered('Table Colorful', 1, 3), ...numbered('Table Columns', 1, 5), ...numbered('Table Grid', 1, 8), ...numbered('Table List', 1, 8),
  ...numbered('Table 3D effects', 1, 3), 'Table Contemporary', 'Table Elegant', 'Table Professional', ...numbered('Table Subtle', 1, 2),
  ...numbered('Table Web', 1, 3), 'Balloon Text', 'Table Grid', 'Table Theme', 'Placeholder Text', 'No Spacing', ...LIGHT, ...DARK,
  ...accents(1, 1, LIGHT), 'Revision', 'List Paragraph', 'Quote', 'Intense Quote', ...accents(1, 1, DARK), ...accents(2, 6, [...LIGHT, ...DARK]),
  'Subtle Emphasis', 'Intense Emphasis', 'Subtle Reference', 'Intense Reference', 'Book Title', 'Bibliography', 'TOC Heading',
  ...numbered('Plain Table', 1, 5), 'Grid Table Light', ...tables('Grid'), ...tables('List'), 'Mention', 'Smart Hyperlink', 'Hashtag', 'Unresolved Mention', 'Smart Link',
];

export const NORMAL = 0, DEFAULT_FONT = 65, NORMAL_TABLE = 105, NO_LIST = 107, USER_STYLE = 0xffe;
// Their numbers. Word does not mind capitals in these names.
export const STYLE_NUMBERS: ReadonlyMap<string, number> = new Map(STYLE_NAMES.map((name, number) => [name.toLowerCase(), number]));
// The first places of a style sheet belong to styles that every document has: normal text, the nine headings, and the
// default ones of the other kinds.
export const FIXED: readonly number[] = [NORMAL, 1, 2, 3, 4, 5, 6, 7, 8, 9, DEFAULT_FONT, NORMAL_TABLE, NO_LIST];
