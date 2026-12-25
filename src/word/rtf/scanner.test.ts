import { expect, test } from 'vitest';
import { ByteBuffer, CLOSE, END, HEX, OPEN, Scanner, SYMBOL, TEXT, WORD } from './scanner.ts';

const scan = (source: string): Scanner => new Scanner(Uint8Array.from(source, (letter) => letter.charCodeAt(0)));
function tokens(source: string): (string | number)[] {
  const scanner = scan(source), found: (string | number)[] = [];
  for (let kind = scanner.next(); kind !== END; kind = scanner.next()) {
    if (kind === WORD) found.push(`\\${scanner.name}${scanner.value ?? ''}`);
    else if (kind === TEXT) found.push(source.slice(scanner.start, scanner.at));
    else if (kind === HEX) found.push(scanner.value!);
    else if (kind === SYMBOL) found.push(`sign ${String.fromCharCode(scanner.value!)}`);
    else found.push(kind === OPEN ? '{' : '}');
  }
  return found;
}

test('words, numbers, signs and text', () => {
  expect(tokens("{\\b text\\li-720 a\\'e9\\~b\\\\}\r\n\\par")).toEqual(['{', '\\b', 'text', '\\li-720', 'a', 0xe9, 'sign ~', 'b', 'sign \\', '}', '\\par']);
});

test('one space ends a word and is no text', () => {
  expect(tokens('\\b  a\\i-b')).toEqual(['\\b', ' a', '\\i', '-b']);
});

test('what is damaged still ends', () => {
  expect(tokens("\\")).toEqual(['sign \0']);
  expect(tokens("a\\'zz\\'4")).toEqual(['a', 'zz', 4]);
  expect(tokens(`\\${'a'.repeat(100)}`).length).toBeGreaterThan(1);
});

test('a parameter has no more than 32 bits, however long it is', () => {
  const scanner = scan(`\\li${'9'.repeat(400)}\\li-${'9'.repeat(40)}`);
  scanner.next();
  expect(scanner.value).toBe(0xffffffff);
  scanner.next();
  expect(scanner.value).toBe(-0xffffffff);
});

test('a group is skipped with the groups and data in it', () => {
  const scanner = scan('{\\*\\x {a\\}b}\\bin3 }}}c}d');
  scanner.next();
  scanner.skipGroup();
  expect([scanner.next(), scanner.next()]).toEqual([CLOSE, TEXT]);
  expect(scanner.at).toBe(scanner.data.length);
});

test('data as digits, however it is broken into lines', () => {
  const scanner = scan('0a 1\r\nB}'), bytes = new ByteBuffer();
  scanner.next();
  scanner.readHex(bytes);
  expect([...bytes.take()]).toEqual([0x0a, 0x1b]);
  expect(scanner.next()).toBe(CLOSE);
});
