// The fonts of an application on the web, from a directory on its server that tools/fonts/pack.ts makes, and how words are
// divided in its languages:
//
//   const web = await webFonts('/fonts/');
//   do pages = layOut(document, { fonts: web.fonts, hyphenate: web.hyphenate }); while (await web.load());
export type { FaceSet } from '../faces.ts';
export { type WebFonts, webFonts, type WebFontsOptions } from '../web.ts';
