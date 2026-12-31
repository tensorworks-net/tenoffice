import { describe, expect, it } from 'vitest';
import { luminance, parseRgb, type Color, type Rgba } from '../../core/color.ts';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { newPage } from '../blank.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import { gradientOf } from '../layout/fills.ts';
import { loadPainters } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { placeOf } from '../formula/parse.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { themeFor } from '../resolve/theme.ts';
import { themeOf } from '../resolve/theme-part.ts';
import { cellsOf, drawingOf, shapeOf, viewIn } from '../testing.ts';
import { addComment, applyTheme, lookOf, makeTheme, pageColorOf, quickStyles, selectShapes, setCell, setLook, setPageColor, setPageLook, setQuickStyle, setVariant, settled, textLookOf, themeColors, THEMES, themeOn, themesIn, viewAt } from './index.ts';

const P: Path = ['pages', 0], at = (i: number, page = 0): Path => ['pages', page, 'shapes', i], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const box = (name: string, x: number) => ({ name, x, y: 20, width: 90, height: 40, text: name });
const two = (): VisioDocument => createDrawing({ pages: [{ shapes: [box('a', 20), { ...box('b', 200), look: { fill: { type: 'solid', color: { rgb: 'ABCDEF' } } } }] }, { shapes: [box('c', 20)] }] });
const look = (drawing: VisioDocument, path: Path) => lookOf(viewAt(drawing, path)!), fill = (drawing: VisioDocument, path: Path): unknown => { const { fill } = look(drawing, path); return fill.type === 'solid' ? 'rgb' in fill.color && fill.color.rgb : fill.type; };
const theme = (name: string) => THEMES.find((one) => one.name === name)!, contrast = (a: Rgba, b: Rgba): number => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]; return (high + 0.05) / (low + 0.05); };
const shown = (color: Color): Rgba => parseRgb((color as { rgb: string }).rgb), letters = (drawing: VisioDocument, path: Path) => textLookOf(viewAt(drawing, path)!).character;

describe('ready themes', () => {
  it('have all that a theme of Visio has', () => {
    for (const choice of THEMES) {
      const part = done(two(), applyTheme(two(), undefined, choice)).themeParts![0]!, read = themeOf(part)!;
      expect([read.name, read.index, read.background, read.font.latin]).toEqual([choice.name, choice.number, choice.background, choice.font]);
      expect(read.variants.map(({ colors, styles }) => [colors.length, styles.length])).toEqual([[7, 4], [7, 4], [7, 4], [7, 4]]);
      for (const formats of [read.shapes, read.connectors]) expect([formats.fills.length, formats.lines.length, formats.effects.length, formats.letters.length, formats.ends.length]).toEqual([6, 6, 6, 6, 7]);
    }
  });

  it('have text that can be read on every quick style', () => {
    for (const choice of THEMES) for (const variant of [0, 1, 2, 3]) {
      const drawing = applyAll(two(), applyTheme(two(), undefined, choice, { variant }).ops);
      for (const { fill, text, color, format } of quickStyles(drawing, P)) {
        const colors = fill.type === 'solid' ? [fill.color] : fill.type === 'gradient' ? fill.stops.map((stop) => stop.color) : [];
        for (const one of colors) expect(contrast(shown(one), shown(text)), `${choice.name} ${variant} ${color}/${format}`).toBeGreaterThan(4);
      }
    }
  });

  it('come back from a file', async () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Harbor'), { variant: 2 })), again = await read(await write(drawing));
    expect(themeOn(again, P)).toMatchObject({ theme: { name: 'Harbor', colors: theme('Harbor').colors, variants: theme('Harbor').variants }, variant: 2 });
    expect(look(again, at(0))).toEqual(look(drawing, at(0)));
  });
});

describe('applying a theme', () => {
  it('uses the last part of a shared scheme and rechecks the group after a member has been read', async () => {
    const before = two(), choice = makeTheme({ name: 'Pine', colors: ['4080C0'], dark: '202428', font: 'Georgia' });
    const drawing = done(before, applyTheme(before, undefined, choice)), part = drawing.themeParts![0]!;
    const old = { id: 'theme1', xml: part.xml.replaceAll('Georgia', 'Courier New') };
    const member = shapeOf('2', {
      ColorSchemeIndex: 65534, EffectSchemeIndex: 65534, FontSchemeIndex: 65534, ConnectorSchemeIndex: 65534,
      QuickStyleFillColor: 0, QuickStyleFillMatrix: 0, FillBkgnd: ['Themed', 'THEMEVAL()'],
    }, { sections: { Character: { rows: { 0: { cells: cellsOf({ Font: ['Themed', 'THEMEVAL()'] }) } } } } });
    const group = shapeOf('1', { ColorSchemeIndex: choice.number, FontSchemeIndex: choice.number, EffectSchemeIndex: choice.number }, { type: 'group', shapes: [member] });
    const made = { ...drawing, themeParts: [old, { ...part, id: 'theme2' }], pages: [{ ...drawing.pages[0]!, shapes: [group] }] };
    const font = placeOf('Font', 'Character', '0');
    for (const doc of [made, await read(await write(made))]) {
      expect(viewIn(doc, '2').string(font)).toBe('Georgia');
      expect(viewIn(doc, '2').string('FillBkgnd')).toBe('#64707D');
      const off = done(doc, setCell(doc, undefined, at(0), 'ColorSchemeIndex', 543210));
      expect(themeFor(viewIn(off, '2'), 'ColorSchemeIndex')).toBeUndefined();
      expect(viewIn(off, '2').string('FillBkgnd')).not.toBe('#64707D');
      expect(viewIn(off, '2').string(font)).toBe('Georgia');
    }
  });

  it('inherits line and text selectors from the first enabled fill style', () => {
    const own = { QuickStyleLineColor: 3, QuickStyleFontMatrix: 4, SoftEdgesSize: 0.2 };
    const styles = [
      { id: '1', name: 'Ink', cells: cellsOf(own), sections: {} },
      { id: '2', name: 'Pen', cells: cellsOf({ EnableFillProps: 0, QuickStyleLineColor: 7, QuickStyleFontMatrix: 1, LineWeight: 2, SoftEdgesSize: 0 }), fillStyle: '1', sections: {} },
    ];
    const view = viewIn(drawingOf([shapeOf('1', {}, { lineStyle: '2', fillStyle: '2', textStyle: '2' })], { styles }), '1');
    for (const [name, value] of Object.entries(own)) expect(view.number(name)).toBe(value);
    expect(view.number('LineWeight')).toBe(2);
  });

  it('reads THEMEPROP from the selected style, a page override, or an explicit shape override', () => {
    const before = two(), drawing = done(before, applyTheme(before, undefined, theme('Citrus'), { variant: 1 }));
    const ask = (doc: VisioDocument, formula: string) => {
      const changed = done(doc, setCell(doc, undefined, at(0), 'User.Answer', { formula }));
      return viewAt(changed, at(0), true)!.value(placeOf('Value', 'User', 'Answer'));
    };
    const change = (doc: VisioDocument, path: Path, name: string, value: number) => done(doc, setCell(doc, undefined, path, name, value));
    const formula = 'THEMEPROP("Embellishment")', inherited = change(change(drawing, P, 'EmbellishmentIndex', 3), at(0), 'EmbellishmentIndex', 65534);
    expect(ask(drawing, formula)).toBe(2);
    expect(ask(inherited, formula)).toBe(3);
    expect(ask(change(inherited, at(0), 'EmbellishmentIndex', 1), formula)).toBe(1);
    expect(ask(change(inherited, at(0), 'FontSchemeIndex', 0), formula)).toBe(0);
    expect(ask(drawing, 'THEMEPROP("MultiFormat")')).toBe(1);
    const monotone = { ...drawing, themeParts: drawing.themeParts!.map((part) => ({ ...part, xml: part.xml.replaceAll('<vist:variationClrScheme>', '<vist:variationClrScheme monotone="1">') })) };
    expect(ask(monotone, 'THEMEPROP("multiformat")')).toBe(0);
    expect(ask(drawing, 'ISERR(THEMEPROP("unknown"))')).toBe(true);
  });

  it('uses the first style variant in a stencil without page scheme indices', () => {
    const before = two(), drawing = done(before, applyTheme(before, undefined, theme('Citrus'), { variant: 1 }));
    const shape = shapeOf('1', {
      ThemeIndex: 65534, EffectSchemeIndex: 65534, ColorSchemeIndex: 65534, ConnectorSchemeIndex: 65534, FontSchemeIndex: 65534,
      VariationStyleIndex: 65534, EmbellishmentIndex: 65534, Rounding: [7, 'THEMEPROP("Embellishment")'],
    });
    const master = { ...newPage('9', 'Stencil'), shapes: [shape] };
    expect(pageSheets({ ...drawing, masters: [master] }, master, true).shapes[0]!.number('Rounding')).toBe(1);
  });

  it('changes all that nobody gave a look of its own', () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Citrus')));
    expect([at(0), at(1), at(0, 1)].map((path) => fill(drawing, path))).toEqual(['4F7F00', 'ABCDEF', '4F7F00']);
    expect(letters(drawing, at(0))).toMatchObject({ font: { latin: 'Candara' }, color: { rgb: 'FFFFFF' } });
  });

  it('leaves nothing behind when it is taken away', () => {
    const before = two(), themed = done(before, applyTheme(before, undefined, theme('Citrus'))), after = done(themed, applyTheme(themed, undefined, null));
    expect(after.themeParts).toBeUndefined();
    for (const path of [at(0), at(1), at(0, 1)]) { expect(look(after, path)).toEqual(look(before, path)); expect(letters(after, path)).toEqual(letters(before, path)); }
  });

  it('is for one page, and others stay without', () => {
    const before = two(), one = done(before, applyTheme(before, undefined, theme('Citrus'), { page: P })), both = done(one, applyTheme(one, undefined, theme('Ember'), { page: ['pages', 1] }));
    expect([fill(one, at(0)), fill(one, at(0, 1)), themeOn(one, ['pages', 1])]).toEqual(['4F7F00', 'FFFFFF', undefined]);
    expect([fill(both, at(0)), fill(both, at(0, 1)), themesIn(both).map(({ name }) => name)]).toEqual(['4F7F00', 'BF4328', ['Citrus', 'Ember']]);
    expect(themesIn(done(both, applyTheme(both, undefined, theme('Ember')))).map(({ name }) => name)).toEqual(['Ember']);
  });

  it('matches the component IDs separately and keeps parts that another page uses only for effects', async () => {
    const a = theme('Citrus'), b = theme('Harbor'), initial = two();
    const one = done(initial, applyTheme(initial, undefined, a)), both = done(one, applyTheme(one, undefined, b, { page: ['pages', 1] }));
    // Native multitheme drawings can store the effects for the first palette
    // in the second part, and the effects for the second in the first.
    const parts = both.themeParts!.map((part, i) => ({ ...part,
      xml: part.xml.replace(/(<vist:fmtSchemeEx><vist:schemeID schemeEnum=")\d+/, (_, prefix: string) => prefix + (i ? a.number : b.number)),
    }));
    const mixed = { ...both, themeParts: parts }, changed = done(mixed, applyTheme(mixed, undefined, theme('Plain'), { page: ['pages', 1] }));
    expect(quickStyles(mixed, P)).not.toEqual(quickStyles(both, P));
    expect(quickStyles(mixed, P)).toEqual(quickStyles(changed, P));
    for (const doc of [mixed, changed, await read(await write(changed))]) {
      const shape = pageSheets(doc, doc.pages[0]!, true).shapes[0]!;
      expect(themeFor(shape, 'ColorSchemeIndex')?.name).toBe('Citrus');
      expect(themeFor(shape, 'EffectSchemeIndex')?.name).toBe('Harbor');
      expect(themeFor(shape, 'ConnectorSchemeIndex')?.name).toBe('Citrus');
      expect(themeFor(shape, 'FontSchemeIndex')?.name).toBe('Citrus');
      expect(themeOn(doc, P)?.theme.name).toBe('Citrus');
    }
    const picked = done(mixed, applyTheme(mixed, undefined, themesIn(mixed)[0]!, { page: P }));
    expect(picked.pages[0]!.sheet.cells['EffectSchemeIndex']?.value).toBe(b.number);
    expect(picked.pages[0]!.sheet.cells['ColorSchemeIndex']?.value).toBe(a.number);
  });

  it('takes along what was given a look by hand, if that is wanted', () => {
    expect(fill(done(two(), applyTheme(two(), undefined, theme('Citrus'), { reset: true })), at(1))).toBe('4F7F00');
  });

  it('has variants', () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Citrus'))), next = done(drawing, setVariant(drawing, undefined, 2, P));
    expect([fill(next, at(0)), fill(next, at(0, 1)), themeOn(next, P)!.variant]).toEqual(['B05A00', '4F7F00', 2]);
  });

  it('colors the page if it is a dark one', () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Midnight'))), plain = done(drawing, applyTheme(drawing, undefined, theme('Plain')));
    expect(pageColorOf(drawing, 0)).toEqual({ color: { rgb: '1B1D2A' }, follows: true });
    expect([plain.pages.length, pageColorOf(plain, 0)]).toEqual([2, undefined]);
  });

  it('takes one that somebody made of colors', () => {
    const own = makeTheme({ name: 'Ours', colors: ['123456', '654321'], font: 'Arial' }), drawing = done(two(), applyTheme(two(), undefined, own));
    expect(themeOn(drawing, P)?.theme).toMatchObject({ name: 'Ours', colors: ['#123456', '#654321', '#123456', '#654321', '#123456', '#654321'], font: 'Arial' });
  });
});

describe('quick styles', () => {
  it('give a shape a color and a format, in place of what it was given by hand', () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Citrus'))), styled = done(drawing, setQuickStyle(drawing, selectShapes(at(1)), { color: 3, format: 4 }));
    expect([fill(styled, at(0)), fill(styled, at(1))]).toEqual(['4F7F00', 'B05A00']);
    expect(fill(done(styled, applyTheme(styled, undefined, theme('Harbor'))), at(1))).toBe('237A85');
  });

  it('are there without a theme, for that shape alone', () => {
    const before = two(), drawing = done(before, setQuickStyle(before, selectShapes(at(0)), { color: 4, format: 4 }));
    expect([fill(drawing, at(0)), fill(drawing, at(0, 1)), themeOn(drawing, P)]).toEqual(['AD6B12', 'FFFFFF', undefined]);
    expect(fill(done(drawing, applyTheme(drawing, undefined, theme('Harbor'))), at(0))).toBe('A8662A');
  });

  it('look as they are shown', () => {
    const drawing = done(two(), applyTheme(two(), undefined, theme('Orchard'), { variant: 1 }));
    for (const style of quickStyles(drawing, P).filter((_, i) => i % 5 === 0)) {
      const styled = done(drawing, setQuickStyle(drawing, selectShapes(at(0)), style));
      expect(look(styled, at(0))).toMatchObject({ fill: style.fill, line: style.line });
    }
  });
});

describe('colors by the names of a theme', () => {
  it('go on with it', () => {
    const lighter = { theme: 'accent2', changes: [['lumMod', 0.4], ['lumOff', 0.6]] } as const;
    const drawing = done(two(), setLook(two(), selectShapes(at(0)), { fill: { type: 'solid', color: { theme: 'accent2' } }, line: { fill: { type: 'solid', color: lighter } } })), themed = done(drawing, applyTheme(drawing, undefined, theme('Harbor')));
    expect([fill(drawing, at(0)), fill(themed, at(0))]).toEqual(['2F8A5B', '237A85']);
    expect(themeColors(themed, P).accent2).toEqual({ rgb: '237A85' });
    expect(parseRgb((look(themed, at(0)).line!.color as { rgb: string }).rgb)[2]).toBeGreaterThan(0xc0);
  });
});

describe('the color of a page', () => {
  it('lies behind it and is as large, also later', () => {
    const drawing = done(two(), setPageColor(two(), undefined, 0, { rgb: 'FFEEDD' })), larger = done(drawing, setPageLook(drawing, undefined, 0, { width: 1000 }));
    expect([pageColorOf(larger, 0), pageColorOf(larger, 1)]).toEqual([{ color: { rgb: 'FFEEDD' }, follows: false }, undefined]);
    expect(viewAt(larger, at(0, 2))!.number('Width') * 72).toBeCloseTo(1000);
  });

  it('is another one or none again', () => {
    const drawing = done(two(), setPageColor(two(), undefined, 0, { rgb: 'FFEEDD' })), other = done(drawing, setPageColor(drawing, undefined, 0, { rgb: '112233' }));
    expect([other.pages.length, pageColorOf(other, 0)!.color]).toEqual([3, { rgb: '112233' }]);
    expect(done(other, setPageColor(other, undefined, 0, null)).pages).toHaveLength(2);
    const said = done(other, addComment(other, undefined, ['pages', 2, 'shapes', 0], { author: 'Ann', text: 'nice' })), gone = done(said, setPageColor(said, undefined, 0, null));
    expect([said.comments?.length, gone.comments ?? []]).toEqual([1, []]);
  });
});

it('saves the actual connector ends in VDX when the style has only a theme formula', async () => {
  const before = two(), doc = done(before, applyTheme(before, undefined, theme('Citrus'))), page = doc.pages[0]!;
  const wire = shapeOf('1', { ConnectorSchemeIndex: 65534, ColorSchemeIndex: 65534, QuickStyleType: 3, QuickStyleLineMatrix: 2, QuickStyleLineColor: 2 }, { lineStyle: '7' });
  const plain = shapeOf('2', { ConnectorSchemeIndex: 65534, ColorSchemeIndex: 65534, QuickStyleType: 3, QuickStyleLineMatrix: 1, QuickStyleLineColor: 2 }, { lineStyle: '7' });
  const styles = doc.styles.map((style) => style.id === '7' ? { ...style, cells: { ...style.cells, EndArrow: { formula: 'THEMEVAL()' }, EndArrowSize: { formula: 'THEMEVAL()' } } } : style);
  const made = { ...doc, styles, pages: [{ ...page, shapes: [wire, plain] }] };
  for (const one of [made, await read(await write(made, 'vdx'))]) {
    const sheets = pageSheets(one, one.pages[0]!);
    expect(sheets.shapes.map((view) => [view.number('EndArrow'), view.number('EndArrowSize')])).toEqual([[4, 2], [0, 2]]);
  }
});

it('converts theme lookups inside formulas to VDX literals while keeping the other inputs editable', async () => {
  const before = two();
  let doc = done(before, applyTheme(before, undefined, theme('Citrus')));
  const set = (name: string, formula: string) => { doc = done(doc, setCell(doc, undefined, at(0), name, { formula })); };
  set('User.Choose', 'IF(ARG("over"),ARG("ink"),RGB(20,40,60))');
  set('User.Limit', 'THEMEPROP("Embellishment")');
  set('User.Name', 'IF(THEMEPROP("MultiFormat"),"THEMEVAL()","no")');
  set('Char.Color', 'THEMEGUARD(EVALCELL(User.Choose,"ink",THEMEVAL("TextColor",THEMEVAL("Light")),"over",Width>1IN))');
  const field = (name: string) => placeOf('Value', 'User', name), color = placeOf('Color', 'Character', '0');
  const reference = viewAt(doc, at(0), true)!;
  expect(reference.value(color)).toBe('#FFFFFF');
  const back = await read(await write(doc, 'vdx')), view = viewAt(back, at(0), true)!;
  expect([view.value(field('Limit')), view.value(field('Name')), view.value(color)]).toEqual([reference.value(field('Limit')), 'THEMEVAL()', '#FFFFFF']);
  expect(view.find(color)?.formula).toBe('THEMEGUARD(EVALCELL(User.Choose,"ink",RGB(255,255,255),"over",Width>1IN))');
  const narrow = done(back, setCell(back, undefined, at(0), 'Width', 0.5));
  expect(viewAt(narrow, at(0))!.value(color)).toBe('#14283C');
});

it('keeps mixed-case theme names and style conditions that refer to another shape', async () => {
  const first = two(), drawing = done(first, applyTheme(first, undefined, theme('Citrus')));
  const selected = shapeOf('1', { QuickStyleFillMatrix: 255, ColorSchemeIndex: 65534 });
  const formula = 'IF(AND(ISTHEMED(),Sheet.1!QuickStyleFillMatrix=255),THEMEVAL("Accentcolor2"),RGB(0,0,0))';
  const cell = placeOf('Value', 'User', 'Choice'), color = placeOf('Value', 'User', 'Color');
  const shape = shapeOf('2', { ColorSchemeIndex: 65534, EffectSchemeIndex: 65534, ConnectorSchemeIndex: 65534, FontSchemeIndex: 65534 }, {
    sections: { User: { rows: {
      Choice: { cells: cellsOf({ Value: [0, formula] }) },
      Color: { cells: cellsOf({ Value: [0, 'THEMEVAL("AccentColor2")'] }) },
    } } },
  });
  const doc = { ...drawing, pages: [{ ...drawing.pages[0]!, shapes: [selected, shape] }] }, source = viewIn(doc, '2', true);
  expect(source.value(color)).toMatch(/^#[A-F0-9]{6}$/);
  expect(source.value(cell)).toBe(source.value(color));
  const back = viewIn(await read(await write(doc, 'vdx')), '2', true);
  expect(back.find(cell)?.formula).toMatch(/^IF\(AND\(TRUE,255=255\),RGB\(/);
  expect(back.value(cell)).toBe(source.value(cell));
});

it('keeps legacy color and effects schemes independent, including the language-specific typeface', async () => {
  const shape = shapeOf('1', {
    FillForegnd: ['#9AB3D1', 'THEME("FillColor")'], FillBkgnd: [0, 'THEME("FillColor2")'], LineColor: [0, 'THEME("linecolor")'],
    LineWeight: [0, 'THEME("LineWeight")'], Rounding: [0, 'THEME("LineRounding")'], EndArrow: [0, 'THEME("ConnectorEnd")'],
  }, { sections: {
    User: { rows: { msvThemeColors: { cells: cellsOf({ Value: 2 }) }, msvThemeEffects: { cells: cellsOf({ Value: 3 }) } } },
    Character: { rows: { 0: { cells: cellsOf({ Font: ['old', 'THEME("LatinFont")'], AsianFont: ['old', 'THEME("AsianFont")'] }) } } },
  } });
  const start = drawingOf([shape]), before = { ...start, properties: { ...start.properties, language: 'ja-JP' } };
  const first = viewIn(before, '1', true);
  expect(['FillForegnd', 'FillBkgnd', 'LineColor'].map((key) => first.string(key))).toEqual(['#9AB3D1', '#C4D2E3', '#1F497D']);
  expect(first.number('LineWeight')).toBeCloseTo(1 / 60, 8);
  expect(first.number('Rounding')).toBe(0.0625);
  expect(first.string(placeOf('Font', 'Character', '0'))).toBe('Arial');
  expect(first.string(placeOf('AsianFont', 'Character', '0'))).toBe('MS PGothic');
  const after = done(before, setCell(before, undefined, at(0), 'User.msvThemeColors', 56));
  for (const file of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const changed = viewIn(file, '1', true);
    expect(changed.string('FillForegnd').toUpperCase()).toBe('#31B6FD');
    expect(changed.string('FillBkgnd').toUpperCase()).toBe('#68C9FD');
    expect(changed.number('Rounding')).toBe(0.0625);
  }
});

it('updates the color of a data graphic when the linked status changes', async () => {
  const owner = shapeOf('1', {}, { sections: { Property: { rows: { Status: { cells: cellsOf({ Value: 'Available' }) } } } } });
  const linked = shapeOf('2', {
    FillBkgnd: [0, 'THEMEGUARD(IF(User.Fill<>1.5,User.Fill,RGB(192,192,192)))'],
    FillForegnd: [0, 'IF(User.Fill<>1.5,TINT(FillBkgnd,LUMDIFF(THEME("FillColor2"),THEME("FillColor"))),RGB(255,255,255))'],
  }, { sections: { User: { rows: { Fill: { cells: cellsOf({
    Value: [1.5, 'IF(STRSAME("Offline",Sheet.1!Prop.Status,TRUE),THEME(RGB(191,64,64)),IF(STRSAME("Unknown",Sheet.1!Prop.Status,TRUE),THEME(RGB(191,159,64)),1.5))'],
  }) } } } } });
  let doc = drawingOf([owner, linked]);
  for (const [status, color, tint] of [['Offline', '#FD0000', '#FF3939'], ['Unknown', '#FDBE00', '#FFCE39'], ['Available', '#C0C0C0', '#FFFFFF']] as const) {
    doc = done(doc, setCell(doc, undefined, at(0), 'Prop.Status', status));
    for (const file of [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))]) {
      const view = viewIn(file, '2');
      expect(view.string('FillBkgnd').toUpperCase()).toBe(color);
      expect(view.string('FillForegnd').toUpperCase()).toBe(tint);
    }
  }
});

it('uses the original fill pair for legacy highlights and the local color rows for a scheme preview', () => {
  const highlight = shapeOf('1', { FillForegnd: [0, 'TINT(RGB(253,0,0),LUMDIFF(THEME("FillColor2"),THEME("FillColor")))'] });
  const preview = shapeOf('2', { FillForegnd: [0, 'THEME("FillColor")'] }, {
    sections: { User: { rows: { msvThemeFillColor: { cells: cellsOf({ Value: '#5B9BD5' }) } } } },
  });
  const diagram = drawingOf([highlight, preview]);
  expect(viewIn(diagram, '1', true).string('FillForegnd')).toBe('#FF3939');
  expect(viewIn(diagram, '2', true).string('FillForegnd')).toBe('#5B9BD5');
});

it('resolves a fixed color master by UniqueID and updates its users when its color changes', async () => {
  const guid = '{895E87B0-44C4-4079-932F-5EFF12342A19}';
  const source = shapeOf('9', {}, { sections: { User: { rows: { msvThemeFillColor: { cells: cellsOf({ Value: '#223344' }) } } } } });
  const target = shapeOf('1', { FillForegnd: ['#223344', 'THEME("FillColor")'] }, { sections: { User: { rows: {
    msvThemeColors: { cells: cellsOf({ Value: [254, `USE(${guid.toLowerCase()})`] }) },
  } } } });
  const before = drawingOf([target], { masters: [{ id: '8', name: 'Scheme', uniqueId: guid, sheet: { sections: {}, cells: {} }, shapes: [source] }] });
  expect(viewIn(before, '1', true).string('FillForegnd')).toBe('#223344');
  const after = done(before, setCell(before, undefined, ['masters', 0, 'shapes', 0], 'User.msvThemeFillColor', '#AABBCC'));
  expect(viewIn(after, '1').string('FillForegnd').toUpperCase()).toBe('#AABBCC');
  for (const file of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    expect(viewIn(file, '1', true).string('FillForegnd').toUpperCase()).toBe('#AABBCC');
  }
});

it('applies the selected gradient stop to a supplied data color and keeps the color with no theme', () => {
  const start = two(), doc = done(start, applyTheme(start, undefined, theme('Harbor'))), part = doc.themeParts![0]!;
  const gradient = '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="00FF00"><a:alpha val="50000"/></a:srgbClr></a:gs>'
    + '<a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="0" scaled="0"/></a:gradFill>';
  const xml = part.xml.replace(/<a:fillStyleLst>.*?<\/a:fillStyleLst>/, `<a:fillStyleLst>${gradient}</a:fillStyleLst>`);
  const byValue = (id: string, font: number) => shapeOf(id, {
    ThemeIndex: 65534, EffectSchemeIndex: 65534, ColorSchemeIndex: 65534, ConnectorSchemeIndex: 65534, FontSchemeIndex: font, QuickStyleFillMatrix: 1, QuickStyleFillColor: 2,
    Enabled: [0, 'ISTHEMED()'], FillForegnd: [0, 'THEMECBV(2,1)'], FillBkgnd: [0, 'THEMECBV(RGB(255,0,0),2)'], Bad: [0, 'IFERROR(THEMECBV(2,11),77)'],
    Missing: [0, 'IFERROR(THEME("UnknownProperty"),73)'], Outside: [0, 'IFERROR(THEMECBV(999,1),88)'],
  });
  const made = { ...doc, themeParts: [{ ...part, xml }], pages: [{ ...doc.pages[0]!, shapes: [byValue('1', 65534), byValue('2', 0)] }] };
  const active = viewIn(made, '1', true), plain = viewIn(made, '2', true);
  expect(active.is('Enabled')).toBe(true);
  expect(active.string('FillForegnd')).toBe('#FF0000');
  expect(active.string('FillBkgnd')).toBe('#BC0000');
  expect(active.number('Bad')).toBe(77);
  expect(active.number('Missing')).toBe(73);
  expect(active.number('Outside')).toBe(88);
  expect(plain.is('Enabled')).toBe(false);
  expect(plain.string('FillBkgnd')).toBe('#FF0000');
});

it('gets line stops from the line style, including THEMEVAL references and direct overrides', async () => {
  const before = two(), doc = done(before, applyTheme(before, undefined, theme('Harbor'))), part = doc.themeParts![0]!;
  const gradient = '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="123456"/></a:gs><a:gs pos="75000"><a:srgbClr val="987654"><a:alpha val="80000"/></a:srgbClr></a:gs></a:gsLst><a:lin ang="0" scaled="0"/></a:gradFill>';
  const xml = part.xml.replace(/(<a:lnStyleLst><a:ln [^>]*>).*?(<a:prstDash)/, `$1${gradient}$2`);
  const wire = shapeOf('1', { EffectSchemeIndex: 65534, ColorSchemeIndex: 65534, QuickStyleLineMatrix: 1, QuickStyleLineColor: 2,
    Width: [0, 'THEMEVAL("LineStop2Position")'], Height: [0, 'THEMEVAL("LineStop2Transparency")'], LineColor: [0, 'THEMEVAL("LineStop1Color")'] });
  const docWithLine = { ...doc, themeParts: [{ ...part, xml }], pages: [{ ...doc.pages[0]!, shapes: [wire] }] };
  const view = pageSheets(docWithLine, docWithLine.pages[0]!, true).shapes[0]!;
  expect(view.number('Width')).toBeCloseTo(0.75);
  expect(view.number('Height')).toBeCloseTo(0.2);
  expect(view.string('LineColor').toUpperCase()).toBe('#123456');
  expect(gradientOf(view, 'Line')?.stops).toMatchObject([{ at: 0, color: { rgb: '123456' } }, { at: 0.75, color: { rgb: '987654' } }]);
  const fill = { type: 'gradient', stops: [{ at: 0, color: { rgb: 'ABCDEF' } }, { at: 1, color: { rgb: 'C0FFEE' } }] } as const;
  const changed = done(docWithLine, setLook(docWithLine, selectShapes(at(0)), { line: { fill } }));
  for (const drawing of [changed, await read(await write(changed))]) expect(gradientOf(viewAt(drawing, at(0))!, 'Line')?.stops).toEqual(fill.stops);
});

it('loads 3D only when the theme actually gives the quick style a bevel', async () => {
  const start = two(), doc = done(start, applyTheme(start, undefined, theme('Harbor'))), part = doc.themeParts![0]!;
  expect((await loadPainters(doc)).space).toBeUndefined();
  const rig = '<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="morning" dir="tr"/></a:scene3d>';
  const face = '<a:sp3d prstMaterial="metal" contourW="25400"><a:bevelT prst="cross" w="76200" h="38100"/><a:contourClr><a:srgbClr val="ABCDEF"/></a:contourClr></a:sp3d>';
  const xml = part.xml.replace('</a:effectStyle>', rig + face + '</a:effectStyle>');
  const shape = shapeOf('1', { EffectSchemeIndex: 65534, ColorSchemeIndex: 65534, QuickStyleEffectsMatrix: 1, Width: [0, 'THEMEVAL("BevelMaterial")'] });
  const made = { ...doc, themeParts: [{ ...part, xml }], pages: [{ ...doc.pages[0]!, shapes: [shape] }] };
  for (const one of [made, await read(await write(made))]) {
    expect((await loadPainters(one)).space).toBeDefined();
    const view = pageSheets(one, one.pages[0]!, true).shapes[0]!;
    expect(view.number('Width')).toBe(4);
    expect(view.number('BevelTopType')).toBe(3);
    expect(view.number('BevelMaterialType')).toBe(4);
    expect(view.number('BevelLightingType')).toBe(7);
    expect(view.number('BevelLightingAngle')).toBe(45);
    expect(view.string('BevelContourColor').toUpperCase()).toBe('#ABCDEF');
    expect(['BevelTopWidth', 'BevelTopHeight', 'BevelContourSize'].map((key) => view.number(key) * 72)).toEqual([6, 3, 2]);
  }
});
