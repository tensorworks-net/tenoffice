// How ready shapes look: a few parts that each color plays, the same in all stencils. In a drawing with a theme it is the
// theme that has the colors, and those here are what there is without one.
import type { Cell } from '../model.ts';

// A part by its name, one of COLORS, any other color ('#D64545'), or a formula behind '='.
export type Paint = 'fill' | 'area' | 'soft' | 'line' | 'open' | 'text' | 'dark' | 'on' | 'paper' | 'accent' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'none' | keyof typeof COLORS | `#${string}` | `=${string}`;
export interface Look {
  readonly fill?: Paint;
  readonly line?: Paint;
  readonly text?: Paint;
  readonly weight?: number;                // of lines, in points
  readonly dash?: number;                  // Visio's number for the pattern of a line: 2 dashes, 3 dots, 4 both
  readonly round?: number;                 // radius of all corners
  readonly begin?: number;                 // Visio's numbers for what stands at the ends of a line: 4 a filled arrow, 12 an open one
  readonly end?: number;
  readonly endSize?: number;
}

// Those that mean something, such as red for what has failed, are the same in every theme.
export const COLORS = { red: '#D64545', amber: '#F2B134', green: '#3C9D6B', blue: '#2F6FD0', violet: '#7A5CC0', gray: '#8A97A8', pale: '#E3E8EE', white: '#FFFFFF' } as const;
const FILL = '#E9F0F9', LINE = '#3A5478', TEXT = '#1F2D42';

const rgb = (color: string): string => `RGB(${[1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).join(',')})`;
const themed = (name: string, color: string): string => `THEMEVAL("${name}",${rgb(color)})`;
// What stands on the page itself is dark, or light on a dark one: the lines of a theme are for its shapes, and may be hard to see alone.
const onPage = (color: string): string => `IF(LUM(${themed('BackgroundColor', '#FFFFFF')})<120,${rgb('#FFFFFF')},${themed('Dark', color)})`;
const fill = themed('FillColor', FILL);
// What is to be read on a strong color is white, or dark on a light one, also after somebody has given it another.
const readOn = (own: string): string => `IF(RED(${own})*0.299+GREEN(${own})*0.587+BLUE(${own})*0.114>160,${rgb(TEXT)},${rgb('#FFFFFF')})`, ON = readOn('FillForegnd');
// A line on a filling has the color of lines, unless that is nearly as light or dark as what it lies on.
const seenOn = (color: string, own: string): string => `IF(ABS(LUM(${color})-LUM(${own}))<36,${readOn(own)},${color})`;
// Where other shapes go is pale, however strong the color of shapes is, for these have the same.
const paper = themed('BackgroundColor', '#FFFFFF'), area = `IF(ABS(LUM(${fill})-LUM(${paper}))<40,${fill},BLEND(${paper},${fill},0.25))`;
const OF_THEME: Readonly<Record<string, string>> = {
  fill, area, soft: `MSOSHADE(${fill},7)`, line: themed('LineColor', LINE), open: onPage(LINE), text: themed('TextColor', TEXT), dark: onPage(TEXT), on: ON, paper, accent: themed('AccentColor', COLORS.blue), accent2: themed('AccentColor2', COLORS.green), accent3: themed('AccentColor3', COLORS.amber), accent4: themed('AccentColor4', COLORS.violet), accent5: themed('AccentColor5', COLORS.red),
};
// The parts of a group ask the whole, so that they go on with it when somebody gives it another color.
const OF_WHOLE: Readonly<Record<string, string>> = { fill: 'Sheet.1!FillForegnd', soft: 'MSOSHADE(Sheet.1!FillForegnd,7)', line: 'Sheet.1!LineColor', open: 'Sheet.1!LineColor', text: 'Sheet.1!Char.Color' };
const ON_FILL = { whole: seenOn(themed('LineColor', LINE), 'FillForegnd'), part: seenOn('Sheet.1!LineColor', 'Sheet.1!FillForegnd') } as const;

function colorCell(paint: Paint, { isPart, isOnFill }: Standing): Cell {
  const plain = paint.startsWith('#') ? paint : COLORS[paint as keyof typeof COLORS];
  if (isOnFill && (paint === 'line' || (isPart && paint === 'open'))) return { value: TEXT, formula: ON_FILL[isPart ? 'part' : 'whole'] };
  return plain ? { value: plain } : { value: TEXT, formula: paint.startsWith('=') ? paint.slice(1) : (isPart && OF_WHOLE[paint]) || OF_THEME[paint]! };
}

// The theme of the page, whatever the styles of a drawing say of it.
const OF_PAGE = 65_534, THEMED: Readonly<Record<string, Cell>> = Object.fromEntries('ColorSchemeIndex EffectSchemeIndex ConnectorSchemeIndex FontSchemeIndex ThemeIndex'.split(' ').map((name) => [name, { value: OF_PAGE }]));

export interface Painted { readonly cells: Record<string, Cell>; readonly text: Cell }

export interface Standing {
  readonly isPart?: boolean;
  readonly isOnFill?: boolean;             // whether its lines lie on something filled: what it is a part of, or itself
  readonly isPlain?: boolean;              // an outline and nothing more, whose corners are as round as the theme has them
  readonly isOnPaper?: boolean;            // a part of something that has not the color of the shape itself
}

export function painted(look: Look, standing: Standing = {}): Painted {
  const { isPart = false, isPlain = false, isOnPaper = false } = standing, hasOwn = look.fill !== undefined && (look.fill.startsWith('#') || look.fill in COLORS);
  // What has no fill of its own stands on the page, and so do its lines, and the parts that ask it for their color
  const standsAlone = !isPart && ['none', 'paper', 'white', 'area'].includes(look.fill ?? ''), { fill = 'fill', line = standsAlone ? 'open' : 'line', text = fill === 'none' && !isPart || fill === 'paper' || fill === 'white' || fill === 'area' ? 'dark' : hasOwn || (isOnPaper && (fill === 'fill' || fill === 'soft')) ? 'on' : 'text', weight = 1, dash = 1, round, begin, end, endSize } = look, isBody = fill === 'fill' && !isPart;
  const cells: Record<string, Cell> = {
    ...THEMED, LineWeight: { value: weight / 72, unit: 'PT' }, LinePattern: { value: line === 'none' ? 0 : dash }, FillPattern: { value: fill === 'none' ? 0 : 1 }, FillForegnd: colorCell(fill === 'none' ? 'fill' : fill, standing), LineColor: colorCell(line === 'none' ? (standsAlone ? 'open' : 'line') : line, standing),
    // The shadows and shadings of a theme are for whole shapes, not for each stroke in one
    ...(!isBody && { FillGradientEnabled: { value: 0 }, ShdwPattern: { value: 0 } }),
  };
  if (round !== undefined || !isPlain) cells['Rounding'] = { value: (round ?? 0) / 72, unit: 'PT' };
  for (const [name, value] of [['BeginArrow', begin], ['EndArrow', end], ['BeginArrowSize', endSize], ['EndArrowSize', endSize]] as const) if (value !== undefined) cells[name] = { value };
  // What stands out against the rest is to go on doing so when the whole is given one color
  if (isPart && fill !== 'fill' && fill !== 'none') cells['LockFromGroupFormat'] = { value: 1 };
  return { cells, text: colorCell(text, standing) };
}
