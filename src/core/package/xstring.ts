// ST_Xstring, the strings of Office that may hold any character: what XML has no place for is written _x000D_, and so is
// the _ of what only looks like that.
export const unescapeCharacters = (text: string): string =>
  (text.includes('_x') ? text.replace(/_x([\da-fA-F]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : text);

export const escapeCharacters = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/_(?=x[\da-fA-F]{4}_)|[\0-\x1f\ufffe\uffff]/g, (character) => `_x${character.charCodeAt(0).toString(16).padStart(4, '0')}_`);
