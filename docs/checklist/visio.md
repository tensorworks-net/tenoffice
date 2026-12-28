# Visio's drawings (`visio`)

Drawings of Visio since 2013: read, shown, edited and written. The specification is [MS-VSDX]; what it does not say was
found by comparing with the previews that Visio itself puts into its files. In the model a shape is what it is in Visio, a
sheet of cells with values and formulas, for these are what makes a connector follow its shapes (`visio/model.ts`).
Beside the tests of each part, `visio/edit/edit.fuzz.test.ts` tries all commands at random, alone and by two people at once, and
`visio/edit/fits.fuzz.test.ts` what strangers may send. There is no interface for it yet.

## Files (`visio/vsdx`)

- [x] vsdx vstx vssx, and with macros vsdm vstm vssm, read and written, with a password too
- [x] Pages, those that lie behind others, masters, style sheets, themes, colors, pictures, properties of the document
- [x] Cells with value, unit, formula and error; rows and sections, also those that only say that the master's is gone
- [x] What the model has no place for is kept and written again: windows, data connections, comments, macros, embedded files, icons of masters
- [x] What was not changed is written as it was read, and the same drawing gives the same bytes
- [x] Two shapes, pages or masters with the same number: the later one gets another. Parts that lead to one another in circles come to an end
- [ ] Drawings from before 2013: vsd vss vst, for which there is no specification, and vdx vsx vtx in XML. They are named, not read

## Formulas (`visio/formula`)

- [x] Numbers with units, cells of the shape, of others, of pages, the document, masters and styles, by name or by number
- [x] Functions for numbers, texts, dates, colors, points and angles, conditions, and those about shapes, pages, the document and themes
- [x] Format pictures for numbers, units, fractions, dates and texts
- [x] Errors as values, `ISERR` and its like; formulas that go round in circles come to an end
- [~] Of 34,342 formulas in 62 files of others 33,106 come to what was saved beside them. 107 do not: 59 of them in one file, others about themes. 1,129 are not compared, for they do something
  when run, ask for the size of a text, which takes fonts, or for the shapes of a container
- [ ] What a formula does when it is run: `SETF`, `RUNADDON`, `CALLTHIS`, `DOCMD`. It is kept
- [-] Names of functions and cells in other languages: files have the English ones

## Looks (`visio/resolve`, `visio/layout`)

- [x] What a shape has from its master, its styles and the theme, with quick styles and variants
- [x] Geometries: lines, arcs, ellipses, elliptical arcs, splines, NURBS, polylines, infinite lines, relative rows; several in one shape, with and without fill or line
- [x] Fills: colors, the 23 hatchings and 16 shadings from before 2013, gradients; transparency
- [x] Lines: 23 patterns, widths, compound lines, caps, rounded corners, the 45 things that stand at ends, in seven sizes
- [x] Shadows, glows, soft edges, reflections
- [x] Texts: rows for letters, paragraphs and tabs, bullets, margins, turned blocks, fields that say what is so now, a background behind the text
- [x] Pictures, among them metafiles; what an embedded object shows
- [x] Groups in groups, mirrored and turned; scales of pages; pages that lie behind; layers that are not seen or not printed
- [x] Canvas, SVG, PDF and print, as for every document here
- [x] After a change only what is different is painted: with a thousand shapes on a page some 2 ms
- [ ] Bevels, turning in three dimensions, and lines as if drawn by hand (Sketch). They are kept
- [ ] Lines that jump over others where they cross. The settings are kept
- [ ] Patterns, line ends and fills that somebody made as a master (`USE("…")`): the plain ones are shown
- [ ] Data graphics are shown as the shapes that they are, and do not follow the data

## Editing (`visio/edit`)

- [x] New shapes by any outline that DrawingML has a name for, texts, lines, pictures; copies of masters, from the drawing or from a stencil
- [x] Move, resize by eight handles, turn, mirror, exact places, align, distribute, order; locks count
- [x] Group and ungroup, also copies of masters, which then say all by themselves
- [x] Connectors, straight, with corners or curved, glued to a point of a shape or to the shape as a whole; they follow, and go around what stands in their way
- [x] Delete: lines let go, groups left empty go, formulas that asked for the shape stay at what they had
- [x] Copy, paste and duplicate, with masters, styles, layers and pictures, and glue among the copies. What is copied is a file of its own
- [x] Fills, lines, ends, shadows, glows, soft edges; back to what the style says
- [x] Text with everything that `core/text/edit` has, for some letters or whole shapes; fields. Labels of lines are as large as what is in them
- [x] Any cell, with a value or a formula. All that goes by it is worked out again, in other shapes too
- [x] Shape data, layers, links, locks
- [x] Pages: add, copy, delete, move, rename, size, scale, fitted to what is on them, one behind another
- [x] Undo and redo, and several people at once: `editDrawing`, `repair`
- [~] Lines go around shapes, not around one another; those that run along each other are not moved apart
- [ ] Containers, lists and callouts: they are groups or single shapes, and what is in them does not come along
- [ ] Laying out a whole page by itself, and keeping the same distance when shapes are put in
- [ ] New masters and stencils out of shapes, other themes and variants
- [ ] Comments: kept, not shown, not made
- [ ] An interface: toolbars, stencils beside the page, and what turns keys and the pointer into these commands (`visio/input`)
