# Number formats

ECMA-376 part 1, 18.8.30 and 18.8.31, and what Excel does beyond them. `sheets/number/`. Checked with `test/numbers.corpus.ts` against the tables of
what Excel shows that Apache POI and SheetJS have collected.

## Codes (`code.ts`)

- [x] Up to four sections: positive, negative, zero, text. With one or two, which numbers and signs they are for
- [x] Conditions (`[>=100]`), and which section then writes the minus sign
- [x] Colors: the eight names, and `[Color 1]` to `[Color 56]`
- [x] Text in quotes, behind `\`, and the signs that need neither
- [x] `_x` and `*x`: given as places in the text (`pads`, `fill`), for only who draws the cell knows widths
- [x] `[$€-407]`: a currency sign, and the language, calendar and digits that the number behind it says
- [x] Codes that make no sense show something. What Excel refuses to take (an `n` without quotes, a `t` before a point) is shown all the same, and marked as `refused`: `TEXT` gives `#VALUE!` for it

## Numbers (`format.ts`, `decimal.ts`)

- [x] `0`, `#`, `?`, points, thousands separators, scaling by commas, percent, several percent signs, text between digits
- [x] Rounding as Excel does: on the 15 digits it keeps, halves away from zero
- [x] Scientific, also with several digits before the point (`##0.0E+0`), `E-`
- [x] Fractions with a given denominator or a limit on its digits, with and without whole numbers.
  Matched 6,006 generated displays in Excel 2021 across cell formatting and TEXT. The exact remainders
  matter at the denominator limit. In `# ?/?`, Excel shows 0.3 as 2/7 and 0.1 + 0.2 as 1/3
- [x] `General`: 11 characters in a cell of the usual width, or what `width` says there is room for; exponents where Excel has them
- [x] Text with `@`, several times or not at all; logical values go the same way, as TRUE and FALSE. Errors do not mind the format
- [x] Negative dates and dates after 9999: `overflow`, for the cell is filled with `#`

## Dates and times (`date.ts`)

- [x] `y m d h s`, `mmmmm`, `m` as minutes beside hours or seconds, `AM/PM`, `A/P`, fractions of seconds, `[h]` `[m]` `[s]`
- [x] The 1900 system with its 29 February 1900, and the 1904 system
- [x] `[$-F800]` and `[$-F400]` (`[$-x-sysdate]`, `[$-x-systime]`), the long date and the time as the system has them: by the reader's `locale`, or by the code behind them if none is given. The same goes for the short date `m/d/yyyy`, alone or with a time
- [~] Names of months and days, and halves of the day, in other languages: from the browser's `Intl`. A few are abbreviated differently from Windows
- [x] Calendars: Thai (`b`, `[$-107041E]`), Japanese eras (`g`, `e`), Taiwan (`[$-404]e`)
- [x] The Korean, Hebrew and Persian calendars, and the lunar ones of China and Korea (`[$-130000]`), where leap months count as months. Japan's lunar one is taken from China's
- [~] Hijri calendars: from `Intl`. `B2` and calendar 6 go by a table, as Windows does. Of the dates in SheetJS' `cal.tsv` two thirds agree, the others are a day off: that Excel went by the moon (`islamic` of ICU has all of them)

## Languages (`locale.ts`, `builtin.ts`)

- [x] Separators of the `locale` that the caller asks for: also Swiss and Indian ones. Groups of three digits, or of two in India
- [x] Languages by number (`[$-409]`) and by name (`[$-en-US]`, `[$-th-TH,D07]`, `[$-ja-JP-x-gannen]`)
- [x] Digits: Arabic, Persian, Devanagari, Thai and so on (`[$-2000000]`), `[DBNum1]` to `[DBNum3]` in Chinese, Japanese and Korean
- [~] `[NatNum1]` to `[NatNum8]`, which only LibreOffice writes. Those in Hangul and in words (9 to 12) are left out of what is shown
- [x] The formats that files name by a number (0 to 49), with those of Chinese, Japanese, Korean and Thai files (27 to 36, 50 to 81), known by the character set of their usual font. In other files these are plain dates, times and numbers, as in Excel outside of Asia
- [x] Short dates by country
- [x] Names that Office's HTML and SpreadsheetML 2003 have for formats (`Short Date`, `named.ts`)

## Typed input (`input.ts`)

- [x] Numbers with separators, signs, parentheses, currency, percent, exponents, fractions; dates and times in the usual orders; logical values; errors
- [x] The format that a cell without one gets by it
- [x] `'` for text, `=`, `+`, `-` and `@` for formulas, `5` in a cell of percentages
- [x] In the order and with the separators of other places
- [x] Names of months, in English and in the language of the place
