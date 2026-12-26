// Documents for those who do not see them, or not well, and for the browser's own search, translation and voice. We draw on a
// canvas, where they find nothing. So the applications say as a tree of plain data what is on a page (`accessPage` of
// word/layout/access, `accessSlide` of slides/layout/access, `accessSheet` of sheets/layout/access), and here that becomes elements.
//
//   const layer = new AccessLayer({ fonts, activate: ({ path, offset }) => … }), announcer = new Announcer();
//   canvas.setAttribute('aria-hidden', 'true');
//   canvas.after(layer.element);                              // both in an element with `position: relative`
//   document.body.append(announcer.element);                  // one is enough
//   layer.show(accessPage(layout, 0), pixelsPerPoint);        // again after each change: only that is touched. It may wait until
//                                                             // the page is painted, or a sheet is no longer scrolled
//   announcer.say(contextChange(before, after));              // when the caret has moved
//
// There is one focus, the text field of core/text/edit/input. It tells a screen reader what is typed and where the caret goes; the
// layer is what it reads when it wanders through the page; the announcer says what neither can.
export { AccessLayer, type AccessLayerOptions } from './layer.ts';
export { Announcer, announceThing, contextChange } from './announce.ts';
export { nodesIn, positionOf, textIn, trailTo, type AccessLook, type AccessNode, type AccessRole, type Trail, type Turn } from './tree.ts';
export { describeChart, describeDrawing } from './describe.ts';
export { ENGLISH, type AccessWords, type ChartPartWords, type ChartWords, type ContextWords, type Thing } from './words.ts';
