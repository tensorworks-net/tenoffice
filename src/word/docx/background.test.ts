import { expect, test } from 'vitest';
import type { Fill } from '../../core/drawing/model.ts';
import { child } from '../../core/package/xml.ts';
import { createDocument } from '../create.ts';
import type { WordDocument } from '../model.ts';
import { readPackage } from './read.ts';
import { fileOf, partOf, written } from './testing.ts';

const again = (document: WordDocument): WordDocument => readPackage(written(document));
const kept = (backgroundFill: Fill, more: Partial<WordDocument> = {}): Fill | undefined => again({ ...createDocument(), ...more, backgroundFill }).backgroundFill;
const RED = { rgb: 'FF0000' }, BLUE = { rgb: '0000FF' }, WHITE = { rgb: 'FFFFFF' };

test('a plain color is no more than that', () => {
  const document = again({ ...createDocument(), background: RED });
  expect(document.background).toEqual(RED);
  expect(document.backgroundFill).toBeUndefined();
  expect(partOf(document, '/word/document.xml')).toMatch(/<w:background w:color="FF0000"\/>/);
});

test('gradients', () => {
  const stops = [{ at: 0, color: RED }, { at: 0.25, color: WHITE }, { at: 1, color: BLUE }];
  expect(kept({ type: 'gradient', stops, angle: 45 })).toMatchObject({ type: 'gradient', stops, angle: 45 });
  const spread: Fill = { type: 'gradient', stops: [stops[0]!, stops[2]!], path: 'rect', focus: { left: 0.5, top: 0.25, right: 0.5, bottom: 0.75 } };
  expect(kept(spread)).toMatchObject({ ...spread, path: expect.stringMatching(/rect|shape/) });
});

test('patterns and pictures', () => {
  const pattern: Fill = { type: 'pattern', preset: 'zigZag', foreground: RED, background: BLUE };
  expect(kept(pattern)).toEqual(pattern);
  const media = { 'a.png': { type: 'image/png', data: new Uint8Array([1, 2, 3]) } };
  expect(kept({ type: 'image', media: 'a.png', tile: {} }, { media })).toMatchObject({ type: 'image', media: 'a.png', tile: {} });
  expect(kept({ type: 'image', media: 'a.png' }, { media })).not.toHaveProperty('tile');
});

test('as Word writes one', () => {
  const file = fileOf('<w:p/>'), root = file.xml('/word/document.xml')!;
  const vml = fileOf('<v:background id="_x0000_s1025" o:bwmode="white" fillcolor="red"><v:fill color2="blue" angle="-90" focus="100%" type="gradient"/></v:background>').xml('/word/document.xml');
  file.set('/word/document.xml', file.type('/word/document.xml'), { ...root, children: [{ name: 'w:background', attributes: { 'w:color': 'FF0000' }, children: child(vml, 'w:body')!.children }, ...root.children] });
  expect(readPackage(file)).toMatchObject({ background: RED, backgroundFill: { type: 'gradient', angle: 180, stops: [{ at: 0, color: RED }, { at: 1, color: BLUE }] } });
});
