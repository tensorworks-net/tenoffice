// Where links lead that come out of files. A document may say anything, `javascript:` too, so whatever goes into a page (HTML,
// SVG and PDF that we write, and what an application opens on a click) comes through here first. Documents themselves keep
// their links as they are.

// Those that lead to a place, and do not run or open anything on the computer of whoever clicks. `file:` is not one of them:
// on a page it is of no use, and from a PDF it can start programs and tell a server on the other end who is there.
const SCHEMES = new Set(['http', 'https', 'mailto', 'tel', 'sms', 'callto', 'sip', 'sips', 'xmpp', 'ftp', 'ftps', 'news', 'webcal', 'geo']);

// The address if it may be followed, or undefined. One without a scheme leads to somewhere beside the page; but `\\server` is a computer
// to Windows, which tells it who is there.
export function safeLink(url: string): string | undefined {
  const seen = url.replace(/[\0-\x20\x7f-\xa0\u2028\u2029\ufeff]/g, ''), scheme = /^([^/?#]*?):/.exec(seen)?.[1]; // browsers do not see these
  if (/^(?:\\[\\/]|\/\\)/.test(seen)) return undefined;
  return scheme === undefined || SCHEMES.has(scheme.toLowerCase()) ? url : undefined;
}

// For `src`: also a picture that is in the address itself. As a picture not even SVG runs or fetches anything.
export const safeSource = (url: string): string | undefined => (/^(?:data:image\/|blob:)/i.test(url) ? url : safeLink(url));
