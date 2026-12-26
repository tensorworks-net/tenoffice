// Where other files are. The binary formats have paths, 'C:\My files\x.avi'; the model has what stands in OOXML, where
// Office makes an address of them: 'file:///C:\My%20files\x.avi'.
const LOCAL = /^(?:[a-z]:[\\/]|\\\\)/i, SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const FORBIDDEN = /[\s"<>^`{|}]/g, ENCODED = /%(?:2[0235]|3[CE]|5E|60|7[BCD])/gi;

export const urlOf = (path: string): string => (LOCAL.test(path) ? `file:///${path.replace(/[%#]/g, encodeURIComponent)}` : SCHEME.test(path) ? path : path.replaceAll('\\', '/')).replace(FORBIDDEN, encodeURIComponent);

export function pathOf(url: string): string {
  const [scheme] = /^file:\/{2,3}(?=[a-z]:|\\\\)/i.exec(url) ?? [];
  return scheme ? url.slice(scheme.length).replace(ENCODED, decodeURIComponent) : url;
}
