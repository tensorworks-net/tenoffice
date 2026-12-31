import { describe, expect, test } from 'vitest';
import { paragraph, richText, run } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import type { Master, StyleSheet } from '../model.ts';
import { STYLES } from '../blank.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { outlinesOf } from './geometry.ts';
import { fieldText } from './pages.ts';
import { pageSheets } from './sheets.ts';
import { characterProps, paragraphProps, textBody } from './text.ts';
import { fromPage, toPage } from './transform.ts';

const ROUND = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, one: unknown) => (typeof one === 'number' ? Math.round(one * 1000) / 1000 + 0 : one)));

describe('what a shape has from others', () => {
  const red: StyleSheet = { id: '20', name: 'Red', lineStyle: '3', fillStyle: '3', textStyle: '3', cells: cellsOf({ FillForegnd: '#FF0000', LineWeight: 0.05 }), sections: {} };
  const master: Master = { id: '4', name: 'Valve', sheet: { cells: {}, sections: {} }, shapes: [shapeOf('5', { ...PLACED, Height: [1, 'Width*0.5'], LineWeight: 0.03, Rounding: 0.1 }, {
    type: 'group', fillStyle: '20', sections: { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: [2, 'Width'], Y: 0 }]) }, text: richText('Valve'), shapes: [shapeOf('6', { ...PLACED, Width: [2, 'Sheet.5!Width'] })],
  })] };
  const copy = shapeOf('1', { PinX: 5, PinY: 5, Width: 4 }, { type: 'group', master: '4', shapes: [{ id: '2', type: 'shape', masterShape: '6', cells: {}, sections: {} }] });
  const { lineStyle: _, fillStyle: __, textStyle: ___, ...bare } = copy, drawing = drawingOf([bare], { masters: [master], styles: [...STYLES, red] }), view = viewIn(drawing, '1');

  test('its own, then its master, then styles, each for its kind of cell', () => {
    expect([view.number('Width'), view.number('Rounding'), view.number('LineWeight'), view.string('FillForegnd')]).toEqual([4, 0.1, 0.03, '#FF0000']);
    expect(view.number('EndArrowSize')).toBe(2);     // of the first style
    expect(view.find(placeOf('Width'))?.own).toBe(true);
    expect(view.find(placeOf('Rounding'))?.own).toBe(false);
  });

  test('formulas of the master work with the sizes of the copy, also in what is inside', () => {
    expect(view.number('Height')).toBe(2);
    expect(view.shapes.map((inner) => [inner.id, inner.number('Width')])).toEqual([['2', 4]]);
    expect(viewIn(drawing, '2').number('Width')).toBe(4);
  });

  test('TYPE identifies the sheet at a qualified call and the owner of an unqualified call', () => {
    const check = shapeOf('1', {
      Self: [0, 'TYPE()'], Member: [0, 'Sheet.2!TYPE()'], Guide: [0, 'Sheet.3!TYPE()'], Foreign: [0, 'Sheet.4!TYPE()'],
      Page: [0, 'ThePage!TYPE()'], Document: [0, 'TheDoc!TYPE()'], Style: [0, 'Styles!Red!TYPE()'],
    }, { type: 'group', shapes: [shapeOf('2', {})] });
    const target = viewIn(drawingOf([check, shapeOf('3', {}, { type: 'guide' }), shapeOf('4', {}, { type: 'picture' })], { styles: [red] }), '1', true);
    expect(['Self', 'Member', 'Guide', 'Foreign', 'Page', 'Document', 'Style'].map((key) => target.number(key))).toEqual([71, 72, 77, 78, 70, 79, 74]);
  });

  test('only TheText of the referenced sheet can be measured', () => {
    const drawing = drawingOf([shapeOf('1', {
      Good: [0, 'TEXTWIDTH(Sheet.2!TheText)'], GoodHeight: [0, 'TEXTHEIGHT(TheText, 3 IN)'],
      Other: [0, 'IFERROR(TEXTWIDTH(Sheet.2!Width),17)'], Literal: [0, 'IFERROR(TEXTHEIGHT("a",1 IN),18)'],
      Extra: [0, 'IFERROR(TEXTWIDTH(TheText,2 IN,3 IN),19)'], Unbounded: [0, 'TEXTHEIGHT(TheText)'],
    }), shapeOf('2')]);
    const target = pageSheets(drawing, drawing.pages[0]!, (view, width) => ({ width: Number(view.id), height: width ?? 5 })).get('1')!;
    expect(['Good', 'GoodHeight', 'Other', 'Literal', 'Extra', 'Unbounded'].map((key) => target.number(key))).toEqual([2, 3, 17, 18, 19, 5]);
  });

  test('validation can inspect a formula error without discarding the last saved value', () => {
    const target = viewIn(drawingOf([shapeOf('1', { Result: [37, 'Sheet.55!Width'] })]), '1', true), cell = placeOf('Result');
    expect(target.read(cell)).toBe(37);
    expect(() => target.read(cell, false)).toThrow();
    expect(target.read(cell)).toBe(37);
  });

  test('a stencil drop inherits the master name with its own ID, including across languages', () => {
    const stencil = { ...master, universalName: 'Regulator' };
    const first = shapeOf('9', { Local: ['', 'Sheet.1!NAME(0)'], Universal: ['', 'Sheet.1!NAME(750)'], Member: ['', 'Sheet.2!NAME()'] });
    const target = viewIn(drawingOf([copy, first], { masters: [stencil] }), '9', true);
    expect(['Local', 'Universal', 'Member'].map((key) => target.string(key))).toEqual(['Valve.1', 'Regulator.1', 'Sheet.2']);
  });

  test('MASTERNAME follows a group member back to its stencil, while NAME remains local', () => {
    const stencil = { ...master, universalName: 'Regulator' };
    const extra = shapeOf('8', { Label: ['', 'MASTERNAME()'] });
    const group = { ...copy, shapes: [...copy.shapes!, extra] };
    const caller = shapeOf('9', {
      Root: ['', 'Sheet.1!MASTERNAME()'], Local: ['', 'Sheet.2!MASTERNAME()'], Universal: ['', 'Sheet.2!MASTERNAME(750)'],
      Own: ['', 'Sheet.2!NAME()'], Added: ['', 'Sheet.8!MASTERNAME()'], Unlinked: ['', 'MASTERNAME()'],
    });
    const target = viewIn(drawingOf([group, caller], { masters: [stencil] }), '9', true);
    expect(['Root', 'Local', 'Universal', 'Own', 'Added', 'Unlinked'].map((key) => target.string(key))).toEqual([
      'Valve', 'Valve', 'Regulator', 'Sheet.2', '<no master>', '<no master>',
    ]);
  });

  test('its text and its rows, unless it says otherwise', () => {
    expect(view.text).toEqual(richText('Valve'));
    expect(view.rows('Geometry1')).toEqual(['1', '2']);
    const other = drawingOf([{ ...bare, text: richText('Mine'), sections: { Geometry1: { rows: { 2: { cells: {}, deleted: true } } } } }], { masters: [master], styles: [...STYLES, red] });
    expect(viewIn(other, '1').rows('Geometry1')).toEqual(['1']);
    expect(viewIn(other, '1').text).toEqual(richText('Mine'));
  });

  test('styles and masters that go round in circles come to an end', () => {
    const ring = drawingOf([{ ...bare, master: '4' }], { styles: [{ ...red, id: '20', fillStyle: '20', lineStyle: '21' }, { ...red, id: '21', lineStyle: '20' }], masters: [{ ...master, shapes: [{ ...bare, id: '5' }] }] });
    expect(viewIn(ring, '1').number('EndArrowSize')).toBe(0);
  });
});

test('fields show values in the unit that the cell has, areas as well, and count pages as their format says', () => {
  const field = (value: number, unit: string | undefined, format: string, formula?: string): string => {
    const cells = { Value: { value, ...(unit && { unit }), ...(formula && { formula }) }, Format: { value: format, unit: 'STR' } }, drawing = drawingOf([shapeOf('1', {}, { sections: { Field: { rows: { 0: { cells } } } } })]);
    return fieldText(viewIn(drawing, '1'), { type: 'field', field: '0', text: 'old' });
  };
  expect(field(6_272_640, 'AC', '0 u', 'Width*Height')).toBe('old');          // it is still what it was
  expect(field(9, undefined, '000', 'PAGECOUNT()')).toBe('001');
});

test('numeric units keep their original spelling in the file and compare as numbers in the sheet', () => {
  const shape = shapeOf('1', {}, { cells: {
    Width: { value: '2.50', unit: 'MM' }, Height: { value: '1.00E+1', unit: 'IN' },
    Angle: { value: '-6.033476669664584E-15', unit: 'DA' }, TxtWidth: { formula: 'IF(Width<Height,Width,Height)' },
    PinX: { value: '007', unit: 'NUM' }, TheText: { value: '007', unit: 'STR' },
  } });
  const view = viewIn(drawingOf([shape]), '1');
  expect(view.value('TxtWidth')).toBe(2.5);
  expect(view.value('Angle')).toBe(-6.033476669664584e-15);
  expect(view.value('PinX')).toBe(7);
  expect(view.value('TheText')).toBe('007');
  expect(view.sheet.cells['Width']!.value).toBe('2.50');
});

test('ellipse rows keep their axis convention at a tie and follow a resize through the other axis', () => {
  function axes(width: number, height: number, c: number, d: number, source = '-0.3,1,1,1'): number[] {
    const args = source + ',Width,Height';
    const shape = shapeOf('1', { Width: width, Height: height }, { sections: {
      Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['EllipticalArcTo', {
        X: 1, Y: 0, A: 0.5, B: 0.5, C: [c, '_ELLIPSE_THETA(' + args + ')'], D: [d, '_ELLIPSE_ECC(' + args + ',Geometry1.C2)'],
      }]),
    } });
    const view = viewIn(drawingOf([shape]), '1', true);
    return ['C', 'D'].map((cell) => view.number(placeOf(cell, 'Geometry1', '2')));
  }
  expect(axes(1, 1, -0.75, 1)).toEqual([-0.75, 1]);
  expect(axes(2, 1, -Math.PI, 2)).toEqual([-Math.PI, 2]);
  expect(axes(1, 2, 0, 0.75)).toEqual([0, 0.5]);
  expect(axes(1, 2, 0, 2)).toEqual([-Math.PI / 2, 2]);
  expect(axes(1, 2, 0, 1.25, '-0.3,1,5,4')[1]).toBeCloseTo(2.5);
  expect(axes(1, 1, 0, 1.25, '-0.3,1,5,4')).toEqual([0, 1.25]);
  expect(axes(3, 2, 0, 1.25, '-0.3,1,5,4')[1]).toBeCloseTo(1.2);
});

test('a control row may refer to its own coordinates by name, without masking ordinary cells', () => {
  const handle = (name: string) => ({ cells: cellsOf({ X: 3, Y: 4, DynX: [0, name], DynY: [0, name + '.Y'] }) });
  const shape = shapeOf('1', PLACED, { sections: { Control: { rows: { TextPosition: handle('TextPosition'), Width: handle('Width') } } } });
  const view = viewIn(drawingOf([shape]), '1', true);
  expect(view.number(placeOf('DynX', 'Control', 'TextPosition'))).toBe(3);
  expect(view.number(placeOf('DynY', 'Control', 'TextPosition'))).toBe(4);
  expect(view.number(placeOf('DynX', 'Control', 'Width'))).toBe(2);
});

test('custom ShapeSheet functions keep arguments local to each call and use the requested default lazily', () => {
  const row = (formula: string) => ({ cells: cellsOf({ Value: [-1, formula] }) });
  const shape = shapeOf('1', PLACED, { sections: { User: { rows: {
    Length: row('ARG("length",3 mm)'), Distance: row('EVALCELL(User.Length,"length",20 cm)'),
    Default: row('EVALCELL(User.Length)'), Implicit: row('ARG("absent")'),
    Choose: row('ARG("x",1/0)'), Chosen: row('EVALCELL(User.Choose,"x",0)'),
    Outer: row('EVALCELL(User.Choose,"x",ARG("x")*2)+ARG("x")'), Nested: row('EVALCELL(User.Outer,"x",6)'),
    Missing: row('IFERROR(EVALCELL(User.NoSuchCell),20)'), Invalid: row('IFERROR(EVALCELL(User.Length,"name"),25)'),
    Loop: row('EVALCELL(User.Loop)'), Stopped: row('IFERROR(EVALCELL(User.Loop),42)'),
  } } } });
  const view = viewIn(drawingOf([shape]), '1', true), at = (key: string) => placeOf('Value', 'User', key);
  expect(view.value(at('Distance'))).toBeCloseTo(20 / 2.54, 10);
  expect(view.unit(at('Distance'))).toBe('CM');
  expect(view.value(at('Default'))).toBeCloseTo(3 / 25.4, 10);
  expect(view.unit(at('Default'))).toBe('MM');
  expect(['Implicit', 'Chosen', 'Nested', 'Missing', 'Invalid', 'Stopped'].map((key) => view.value(at(key)))).toEqual([0, 0, 18, 20, 25, 42]);
});

test('long flat expressions keep the order of operations, units, errors and the first referenced sheet', () => {
  const zeros = '0+'.repeat(12_000), shape = shapeOf('1', { ...PLACED,
    Many: [0, '16000' + '-1'.repeat(12_000)],
    PointX: [0, `LOCTOLOC(PNT(0,1),${zeros}Sheet.2!Width+Sheet.3!Width,Width)`],
    Bad: [0, `IFERROR(1/0+${zeros}1,42)`],
  }, { sections: { User: { rows: { Long: { cells: cellsOf({ Value: [0, `1 cm+${zeros}3*2 mm`] }) } } } } });
  const view = viewIn(drawingOf([shape, shapeOf('2', { ...PLACED, PinX: 7 }), shapeOf('3', { ...PLACED, PinX: 11 })]), '1', true);
  expect(view.value('Many')).toBe(4000);
  expect(view.value('PointX')).toBe(5);
  expect(view.value('Bad')).toBe(42);
  const length = placeOf('Value', 'User', 'Long');
  expect(view.value(length)).toBeCloseTo(16 / 25.4, 10);
  expect(view.unit(length)).toBe('CM');
});

test('references use universal names ahead of translations and accept case differences in sheets, rows and cells', () => {
  const first = shapeOf('1', { ...PLACED, Width: 7 }, { name: 'Swimlane', universalName: 'Other' });
  const lane = shapeOf('2', { ...PLACED, Width: 4 }, { name: 'Bahn', universalName: 'SwimLane', sections: {
    User: { rows: {
      visRotateLabel: { localName: 'Drehen', cells: cellsOf({ Value: 1 }) },
      Other: { localName: 'VISROTATELABEL', cells: cellsOf({ Value: 0 }) },
    } },
    Connection: { rows: { 3: { name: 'Corner', cells: cellsOf({ X: 9 }) } } },
  } });
  const label = shapeOf('3', {
    TxtWidth: [0, 'IFERROR(IF(SWIMLANE!User.VISROTATELABEL,BAHN!width,0),0)'],
    Alias: [0, 'Sheet.2!User.drehen.value'],
    NamedPoint: [0, 'Sheet.2!Connections.cornER.x'],
    Styled: [0, 'endarrowsize'],
    Local: [0, 'Pages[pLAn]!Sheet.2!wIdTh'],
    Missing: [0, 'IFERROR(User.NoSuchRow,99)'],
  });
  const doc = drawingOf([first, lane, label]);
  const view = viewIn({ ...doc, pages: [{ ...doc.pages[0]!, universalName: 'Plan' }] }, '3', true);
  view.page.get('2')!.value('width');
  view.value('endarrowsize');
  expect(['TxtWidth', 'Alias', 'NamedPoint', 'Styled', 'Local', 'Missing'].map((key) => view.number(key))).toEqual([4, 1, 9, 2, 4, 99]);
});

test('formulas work with Windows language numbers and can change the tag on the letters', () => {
  const shape = shapeOf('1', { Number: [0, 'Prop.Date.LangID'], Language: [0, 'Char.LangID[1]'] }, { sections: {
    Property: { rows: { Date: { cells: cellsOf({ LangID: 'en-US' }) } } },
    Character: { rows: { 0: { cells: cellsOf({ LangID: ['en-US', '1031'] }) } } },
  } });
  const view = viewIn(drawingOf([shape]), '1', true);
  expect(view.number('Number')).toBe(1033);
  expect(view.number('Language')).toBe(1031);
  expect(characterProps(view).language).toBe('de-DE');
});

test('document timestamps come from file properties and missing timestamps keep the saved date', () => {
  const shape = shapeOf('1', { Year: [0, 'YEAR(DOCCREATION())'], Hour: [0, 'HOUR(DOCLASTEDIT())'], Day: [0, 'DAY(DOCLASTSAVE())'], Printed: [99, 'DOCLASTPRINT()'] });
  const properties = { created: '2020-03-04T11:30:00Z', modified: '2025-08-17T09:33:00Z' };
  const view = viewIn(drawingOf([shape], { properties }), '1', true);
  expect(['Year', 'Hour', 'Day', 'Printed'].map((name) => view.number(name))).toEqual([2020, 9, 17, 99]);
  expect(viewIn(drawingOf([shape], { properties: { printed: '1899-12-30T00:00:00' } }), '1', true).number('Printed')).toBe(0);
});

test('stored values count, and formulas where they are asked for anew', () => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, Height: [9, 'Width*2'] })]);
  expect([viewIn(drawing, '1').number('Height'), viewIn(drawing, '1', true).number('Height')]).toEqual([9, 4]);
});

test('after a change only the sheets that go by it are new', () => {
  const before = drawingOf([shapeOf('1'), shapeOf('2', { ...PLACED, Width: [2, 'Sheet.1!Width'] }), shapeOf('3')]), old = pageSheets(before, before.pages[0]!, true), values = [...old.all()].map((view) => view.number('Width'));
  const page = { ...before.pages[0]!, shapes: [shapeOf('1', { ...PLACED, Width: 7 }), ...before.pages[0]!.shapes.slice(1)] }, after = pageSheets({ ...before, pages: [page] }, page, true);
  expect([values, [...after.all()].map((view) => view.number('Width'))]).toEqual([[2, 2, 2], [7, 7, 2]]);
  expect(after.get('3')!.identity).toBe(old.get('3')!.identity);
});

test('after undo, a new edit can keep the values from the restored version', () => {
  const reader = shapeOf('2', { Width: [2, 'Sheet.1!Width'] });
  const drawing = drawingOf([shapeOf('1'), reader, shapeOf('3')]), page = drawing.pages[0]!;
  const initial = pageSheets(drawing, page, true).get('2')!;
  expect(initial.number('Width')).toBe(2);
  const resized = { ...page, shapes: [shapeOf('1', { Width: 7 }), reader, page.shapes[2]!] };
  const changed = pageSheets({ ...drawing, pages: [resized] }, resized, true).get('2')!;
  expect(changed.number('Width')).toBe(7);
  expect(pageSheets(drawing, page, true).get('2')).toBe(initial);
  const removed = { ...page, shapes: page.shapes.slice(0, 2) };
  const restored = pageSheets({ ...drawing, pages: [removed] }, removed, true).get('2')!;
  expect(restored.identity).toBe(initial.identity);
  expect([restored.number('Width'), changed.number('Width')]).toEqual([2, 7]);
});

test('a beam label uses the drawing unit for an implicit length as in tdf#116728', () => {
  const beam = shapeOf('1', { Caption: ['', 'Prop.Depth&IF(OR(Prop.Depth="",Prop.Width=""),""," x ")&Prop.Width'] }, {
    sections: { Property: { rows: {
      Depth: { cells: { Value: { value: 300 / 25.4, unit: 'MM' } } },
      Width: { cells: { Value: { value: 3.599550056242961, unit: 'DL' } } },
    } } },
  });
  const doc = drawingOf([beam]), page = doc.pages[0]!;
  const label = (unit: string) => {
    const withScale = { ...page, sheet: { ...page.sheet, cells: { DrawingScale: { value: 1, unit } } } };
    return viewIn({ ...doc, pages: [withScale] }, '1', true).string('Caption');
  };
  expect(label('CM')).toBe('300MM x 9.1428571428571CM');
  expect(label('MM')).toBe('300MM x 91.428571428571MM');
});

test('an edited beam retains the inch marks or metric punctuation of its own stencil', () => {
  const shape = shapeOf('1', {
    English: ['12" x 12"', '10in&" x "&14in'],
    Metric: ['300MM. x 300MM.', '250mm&" x "&425mm'],
    Other: ['300MM. x 300MM.', '3cm&" x "&4cm'],
  });
  const view = viewIn(drawingOf([shape]), '1', true);
  expect([view.string('English'), view.string('Metric'), view.string('Other')]).toEqual(['10" x 14"', '250MM. x 425MM.', '3CM x 4CM']);
});

test('container formulas follow reordering even if the containers themselves stay the same', () => {
  const back = shapeOf('1', { Width: 2 }), front = shapeOf('2', { Width: 3 });
  const member = shapeOf('3', {
    Relationships: [0, 'SUM(DEPENDSON(4,Sheet.1!SheetRef(),Sheet.2!SheetRef()),DEPENDSON(5,Sheet.2!SheetRef()))'],
    Width: [0, 'CONTAINERSHEETREF(1)!Width'], Height: [0, 'CONTAINERSHEETREF(2)!Width'],
  });
  const first = drawingOf([back, front, member, shapeOf('4')]), page = first.pages[0]!;
  const values = (shapes: typeof page.shapes) => {
    const view = viewIn({ ...first, pages: [{ ...page, shapes }] }, '3', true);
    return [view.number('Width'), view.number('Height'), view.identity] as const;
  };
  const [w, h, same] = values(page.shapes);
  expect([w, h]).toEqual([3, 2]);
  expect(values([back, front, member, shapeOf('4', { Width: 6 })])[2]).toBe(same);
  expect(values([front, back, member, shapeOf('4')]).slice(0, 2)).toEqual([2, 3]);
});

test('places in turned and mirrored groups, there and back', () => {
  const inner = shapeOf('2', { ...PLACED, Angle: Math.PI / 6 }), drawing = drawingOf([shapeOf('1', { ...PLACED, Angle: Math.PI / 2, FlipX: 1 }, { type: 'group', shapes: [inner] })]), view = viewIn(drawing, '2');
  expect(ROUND(toPage(viewIn(drawing, '1'), { x: 0, y: 0 }))).toEqual({ x: 2.5, y: 3 });
  const there = toPage(view, { x: 0.3, y: 0.7 });
  expect(ROUND(fromPage(view, there))).toEqual({ x: 0.3, y: 0.7 });
});

describe('outlines', () => {
  type Command = (string | number)[];
  type Rows = Parameters<typeof rowsOf>;
  const paths = (...rows: Rows): Command[][] => ROUND(outlinesOf(viewIn(drawingOf([shapeOf('1', PLACED, { sections: { Geometry1: rowsOf(...rows) } })]), '1'), 72).map(({ path }) => path)) as Command[][];

  test('lines, from the top left', () => {
    expect(paths(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 0 }])).toEqual([[['M', 0, 72], ['L', 144, 72], ['L', 144, 0], ['L', 0, 72], ['Z']]]);
    expect(paths(['RelMoveTo', { X: 0, Y: 1 }], ['RelLineTo', { X: 0.5, Y: 0 }])).toEqual([[['M', 0, 0], ['L', 72, 72]]]);
    expect(paths(['MoveTo', { X: 0, Y: 0 }], ['PolylineTo', { X: 2, Y: 1, A: 'POLYLINE(0,0,0.5,1)' }])).toEqual([[['M', 0, 72], ['L', 72, 0], ['L', 144, 0]]]);
  });

  const rounded = (...rows: Rows) => outlinesOf(viewIn(drawingOf([shapeOf('1', { ...PLACED, Rounding: 2 }, { sections: { Geometry1: rowsOf(...rows) } })]), '1'), 72)[0]!.path;
  test('a turn can take the unused part of its incoming edge but only half of the outgoing one', () => {
    const path = rounded(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 0.5, Y: 0 }], ['LineTo', { X: 0.5, Y: 1 }], ['LineTo', { X: 3, Y: 1 }]);
    expect(path.map((entry) => entry.slice(-2))).toEqual([[0, 72], [18, 72], [36, 54], [36, 54], [90, 0], [216, 0]]);
  });

  test('obtuse turns use two cubics tangent to one another and stay on the same circle', () => {
    const down = Math.sqrt(3) / 2;
    const path = rounded(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }], ['LineTo', { X: 0.5, Y: down }]);
    expect(path.map(([op]) => op).join('')).toBe('MLCCL');
    const a = path[2]!, b = path[3]!;
    if (a[0] !== 'C' || b[0] !== 'C') throw new Error('Expected two arcs');
    expect(a[5] - a[3]).toBeCloseTo(b[1] - a[5], 9);
    expect(a[6] - a[4]).toBeCloseTo(b[2] - a[6], 9);
    const r = 36 / Math.sqrt(3);
    for (const end of [a, b]) expect(Math.hypot(end[5] - 36, end[6] - (72 - r))).toBeCloseTo(r, 9);
  });

  test('only a single closed part rounds through its initial move, even if the second part is a point', () => {
    const box: Rows = [['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]];
    const single = rounded(...box);
    expect(single.map(([op]) => op).join('')).toBe('MLCLCLCLCZ');
    expect(single[0]).toEqual(['M', 36, 72]);
    expect(single.at(-2)?.slice(-2)).toEqual(single[0]!.slice(1));
    const parts = rounded(...box, ['MoveTo', { X: 3, Y: 0 }]);
    expect(parts.map(([op]) => op).join('')).toBe('MLCLCLCLZM');
    expect(parts[0]).toEqual(['M', 0, 72]);
  });

  test('a repeated point remains sharp, and the following turn still gets its radius', () => {
    const path = rounded(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }], ['LineTo', { X: 1, Y: 0 }],
      ['LineTo', { X: 1, Y: 1 }], ['LineTo', { X: 3, Y: 1 }]);
    expect(path.map(([op]) => op).join('')).toBe('MLLLCL');
    expect(path[4]?.slice(-2)).toEqual([144, 0]);
  });

  test('arcs go through what they say', () => {
    const [arc] = paths(['MoveTo', { X: 0, Y: 0 }], ['ArcTo', { X: 2, Y: 0, A: -1 }]) as [Command[]];
    expect(arc.at(-1)!.slice(-2)).toEqual([144, 72]);
    expect(arc.some(([, , , , , x, y]) => x === 72 && y === 0)).toBe(true);
    const [circle] = paths(['Ellipse', { X: 1, Y: 0.5, A: 2, B: 0.5, C: 1, D: 1 }]) as [Command[]];
    expect([circle[0], circle.at(-1)]).toEqual([['M', 144, 36], ['Z']]);
  });

  test('splines begin and end where they say', () => {
    const [way] = paths(['MoveTo', { X: 0, Y: 0 }], ['NURBSTo', { X: 2, Y: 1, A: 0, B: 1, C: 0, D: 1, E: 'NURBS(1,3,1,1,0,1,0,1,2,0,0,1)' }]) as [Command[]];
    expect([way[0], way.at(-1)!.slice(-2)]).toEqual([['M', 0, 72], [144, 0]]);
    expect(way.slice(1).every(([kind]) => kind === 'C')).toBe(true);
  });

  test('a loop ending in a spline closes before the next move and at the end of the geometry', () => {
    const loop: Rows = [['MoveTo', { X: 0, Y: 0 }], ['SplineStart', { X: 0, Y: 1, A: 0, B: 0, C: 1, D: 3 }], ['SplineKnot', { X: 2, Y: 1, A: 0 }], ['SplineKnot', { X: 0, Y: 0, A: 0 }]];
    const closed = [['M', 0, 72], ['C', 0, 0, 144, 0, 0, 72], ['Z']];
    expect(paths(...loop, ...loop)).toEqual([[...closed, ...closed]]);
    expect(paths(['RelMoveTo', { X: 0, Y: 0 }], ['RelCubBezTo', { X: 0, Y: 0, A: 0, B: 1, C: 1, D: 1 }])).toEqual([closed]);
    expect(paths(...loop.slice(0, -1), ['SplineKnot', { X: 0.25, Y: 0, A: 0 }])[0]!.at(-1)![0]).toBe('C');
  });

  test('adjacent knots still have finite exact cubic tangents (tdf#165700)', () => {
    const [way] = paths(['MoveTo', { X: 0, Y: 0 }], ['NURBSTo', { X: 2, Y: 1, A: 1, B: 1, C: 1, D: 1, E: 'NURBS(1.0000000000000002,3,1,1,0,1,1,1,2,0,1,1)' }]);
    expect(way).toEqual([['M', 0, 72], ['C', 0, 0, 144, 72, 144, 0]]);
  });

  test('a rational quadratic quarter circle has tangent ends and passes through the diagonal', () => {
    const [way] = paths(['MoveTo', { X: 1, Y: 0 }], ['NURBSTo', { X: 0, Y: 1, A: 0, B: 1, C: 0, D: 1, E: 'NURBS(1,2,1,1,1,1,0,0.7071067811865476)' }]);
    expect(way![1]!.slice(1, 3)).toEqual([72, 63.515]);
    expect(way![2]!.slice(-2)).toEqual([50.912, 21.088]);
    expect(way!.at(-1)!.slice(-4)).toEqual([8.485, 0, 0, 0]);
  });

  test('a malformed spline degree is limited to what its points allow before padding the knots', () => {
    const [way] = paths(['MoveTo', { X: 0, Y: 0 }], ['SplineStart', { X: 1, Y: 1, A: 0, B: 0, C: 1, D: 100000 }], ['SplineKnot', { X: 2, Y: 0, A: 0 }]);
    expect(way).toEqual([['M', 0, 72], ['C', 48, 24, 96, 24, 144, 72]]);
  });

  test('what is not to be shown is not there', () => {
    const drawing = drawingOf([shapeOf('1', PLACED, { sections: { Geometry1: { ...rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 1 }]), cells: cellsOf({ NoShow: 1 }) } } })]);
    expect(outlinesOf(viewIn(drawing, '1'), 72)).toEqual([]);
  });
});

test('how letters, paragraphs and the block of a text look', () => {
  const shape = shapeOf('1', { ...PLACED, VerticalAlign: 2, LeftMargin: 0.5 }, { sections: {
    Character: { rows: { 0: { cells: cellsOf({ Size: 0.25, Style: 3, Color: '#00FF00' }) }, 1: { cells: cellsOf({ Style: 4, Pos: 1 }) } } }, Paragraph: { rows: { 0: { cells: cellsOf({ HorzAlign: 2, SpLine: -1.5, IndLeft: 0.25 }) } } },
  }, text: richText([paragraph([run('x', { style: '1' })])]) }), view = viewIn(drawingOf([shape]), '1');
  expect(characterProps(view)).toMatchObject({ size: 18, bold: true, italic: true, color: { rgb: '00FF00' } });
  expect(characterProps(view, '1')).toMatchObject({ underline: 'single', script: 'super' });
  expect(paragraphProps(view)).toMatchObject({ align: 'end', lineSpacing: { multiple: 1.25 } });
  expect(textBody(view)).toMatchObject({ anchor: 'bottom', insetLeft: 36 });
});
