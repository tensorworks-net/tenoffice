// How dates look: a format code as spreadsheets have it, which core/odf makes of a data style, ↔ the picture that Word's
// fields have after \@. They differ in little: 'm' is a month there and a minute here, and 'h' has 24 hours unless
// it says AM/PM.
const TOKEN = /\[\$-?([^\]]{0,255})\]|\[(h+|m+|s+)\]|"([^"]*)"|\\(.)|(AM\/PM|A\/P)|(y+|m+|d+|h+|s+|q+)|(0+)|./gis;

export function toPicture(code: string): string {
  const half = /AM\/PM|A\/P/i.test(code), tokens = [...code.split(';')[0]!.matchAll(TOKEN)];
  const letter = (at: number, step: number): string => {
    for (let i = at + step; i >= 0 && i < tokens.length; i += step) if (tokens[i]![6] ?? tokens[i]![2]) return (tokens[i]![6] ?? tokens[i]![2])![0]!.toLowerCase();
    return '';
  };
  return tokens.map(([all, language, elapsed, quoted, escaped, noon, unit], i) => {
    if (language !== undefined) return '';
    if (quoted !== undefined) return quote(quoted);
    if (escaped !== undefined) return quote(escaped);
    if (noon) return 'am/pm';
    const own = unit ?? elapsed;
    if (!own) return /[a-z]/i.test(all) ? quote(all) : all;
    const first = own[0]!.toLowerCase();
    if (first === 'm') return (own.length < 3 && (letter(i, -1) === 'h' || letter(i, 1) === 's') ? 'm' : 'M').repeat(Math.min(own.length, 4));
    return first === 'h' ? (half ? 'h' : 'H').repeat(own.length) : own.toLowerCase();
  }).join('');
}
const quote = (text: string): string => (/[a-z']/i.test(text) ? `'${text.replaceAll("'", "''")}'` : text);

const PICTURE = /'((?:[^']|'')*)'|(am\/pm)|(y+|M+|d+|D+|Y+|h+|H+|m+|s+|S+)|./gis;

export function fromPicture(picture: string): string {
  return [...picture.matchAll(PICTURE)].map(([all, quoted, noon, unit]) => {
    if (quoted !== undefined) return `"${quoted.replaceAll("''", "'")}"`;
    if (noon) return 'AM/PM';
    if (unit) return unit.toLowerCase();
    return /[a-z]/i.test(all) ? `"${all}"` : all;
  }).join('');
}
