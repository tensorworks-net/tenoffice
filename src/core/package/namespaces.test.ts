import { expect, test } from 'vitest';
import { child, parseXml } from './xml.ts';

test('drafts and older versions of OpenDocument use the prefixes of the standard', () => {
  const root = parseXml('<o:document xmlns:o="http://openoffice.org/2000/office" xmlns:t="urn:oasis:names:tc:openoffice:xmlns:text:1.0"><t:p/></o:document>');
  expect(root.name).toBe('office:document');
  expect(child(root, 'text:p')).toBeDefined();
});
