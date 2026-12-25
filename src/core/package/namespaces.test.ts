import { expect, test } from 'vitest';
import { isOffice } from './namespaces.ts';
import { child, parseXml } from './xml.ts';

test('drafts and older versions of OpenDocument use the prefixes of the standard', () => {
  const root = parseXml('<o:document xmlns:o="http://openoffice.org/2000/office" xmlns:t="urn:oasis:names:tc:openoffice:xmlns:text:1.0"><t:p/></o:document>');
  expect(root.name).toBe('office:document');
  expect(child(root, 'text:p')).toBeDefined();
});

test('which elements may be in a file of Office', () => {
  expect(['w:p', 'w15:color', 'v:rect', 'mine:own'].every(isOffice)).toBe(true);
  expect(['style:style', 'loext:p', 'text:p', 'xhtml:p'].some(isOffice)).toBe(false);
});
