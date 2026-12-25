// The clipboard towards other programs: what was copied as HTML, SVG and PNG, and HTML pasted. This paints slides and reads
// web pages, which editing alone does not, so it is an entry point of its own; get it by `import()`, and before something
// is copied, for the browser does not wait for it then.
export { piecesOfHtml, textOfHtml, type HtmlOptions, type HtmlPiece } from './html-in.ts';
export { clipHtml, clipPages, clipSvg, pagePng } from './html-out.ts';
export { pasteHtml, pasteHtmlIntoText } from './paste-html.ts';
