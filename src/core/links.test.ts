import { expect, test } from 'vitest';
import { safeLink, safeSource } from './links.ts';

test('only links that lead somewhere are followed, however the others are disguised', () => {
  for (const url of ['https://a.example/?a=b:c#d', 'HTTP://a', 'mailto:a@b', 'tel:+1', '#top', 'other.docx', '/a:b', '?q=javascript:1', '//a.example/b', '']) expect(safeLink(url)).toBe(url);
  for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', '\x01javascript:alert(1)', 'javascript\t:alert(1)', 'data:text/html,<script>', 'vbscript:x', 'file:///etc/passwd', 'C:\\a.exe', 'ms-msdt:/id', 'blob:x', '\ufeffjavascript:1', '\\\\server\\a', '\\\t\\server', '/\\server', '\\/server'])
    expect(safeLink(url)).toBeUndefined();
});

test('a picture may be in its address', () => {
  expect(safeSource('data:image/png;base64,AA==')).toBe('data:image/png;base64,AA==');
  expect(safeSource('data:text/html,x')).toBeUndefined();
  expect(safeSource('javascript:1')).toBeUndefined();
});
