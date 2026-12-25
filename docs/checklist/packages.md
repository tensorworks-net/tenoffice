# Packages and document properties

## OOXML document properties (`core/document/ooxml-properties.ts`)

ECMA-376 part 2 §11 (core properties), part 1 §22.2 (extended), §22.3 (custom), §22.4 (variant types).

- [x] Core: title, subject, creator, keywords, description, language, lastModifiedBy, lastPrinted, created, modified, category, contentStatus, revision
- [x] Core: identifier, version, contentType, and anything else: kept in `extra`
- [x] Extended: Template, Manager, Company, Application
- [x] Extended: TotalTime, HyperlinkBase, and anything else not named here: kept in `extra`
- [-] Extended: Pages, Words, Characters, CharactersWithSpaces, Lines, Paragraphs, Slides, Notes, HiddenSlides, MMClips, PresentationFormat, HeadingPairs,
  TitlesOfParts, HLinks, HyperlinksChanged, LinksUpToDate, ScaleCrop, SharedDoc. The application counts or lists these when it saves, so they are stale after
  any change, and it makes them anew. Left out when writing
- [-] Extended: DocSecurity (says what other parts of the file say), DigSig (a signature does not outlive a change), AppVersion (of the application that saved
  the file). Left out when writing
- [x] Custom: text (lpwstr), whole numbers (i4), real numbers (r8), booleans, dates (filetime)
- [x] Custom of other simple types (lpstr, bstr, date, cy, decimal, i1–i8, ui1–ui8, r4): shown as text or a number, and written back in their own type until
  their value is changed
- [~] Custom, linked to a place in the document (`linkTarget`): the link is kept until the value is changed; the value does not follow its place
- [x] Custom vectors, arrays, blobs, streams, empty and null, class ids, errors: not shown, kept in `extra`
- [x] Dates that are not dates are not written, for Office refuses such a file
- [x] Strict files' relationship types
