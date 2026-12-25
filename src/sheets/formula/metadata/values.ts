// What `index.ts` tells about functions for text, dates, conditions, and what a cell is.
export const TABLE = `
# Text
ARRAYTOTEXT(array, [format]) All values of an array as one text
ASC(text) Wide letters as narrow ones
BAHTTEXT(number) A number as Thai text, in baht
CHAR(number) The character with a number
CLEAN(text) Text without control characters
CODE(text) The number of the first character
CONCAT(text1, [text2], …) Joins texts, also those of ranges
DBCS(text) Narrow letters as wide ones
DOLLAR(number, [decimals]) A number as text, as an amount of money
EXACT(text1, text2) Whether two texts are the same, also in upper and lower case
FIND(find_text, within_text, [start_num]) Where a text is in another; upper and lower case matter
FINDB(find_text, within_text, [start_num]) The same, counted in bytes
FIXED(number, [decimals], [no_commas]) A number as text with a number of decimals
LEFT(text, [num_chars]) The first characters
LEFTB(text, [num_bytes]) The first characters, counted in bytes
LEN(text) How many characters a text has
LENB(text) How many bytes a text has
LOWER(text) Text in lower case
MID(text, start_num, num_chars) Characters from the middle of a text
MIDB(text, start_num, num_bytes) The same, counted in bytes
NUMBERVALUE(text, [decimal_separator], [group_separator]) The number a text stands for, whatever its separators
PHONETIC(reference) How a Japanese text is read
PROPER(text) Text with every word capitalized
REGEXEXTRACT(text, pattern, [return_mode], [case_sensitivity]) What matches a regular expression
REGEXREPLACE(text, pattern, replacement, [occurrence], [case_sensitivity]) Replaces what matches a regular expression
REGEXTEST(text, pattern, [case_sensitivity]) Whether something matches a regular expression
REPLACE(old_text, start_num, num_chars, new_text) Puts other characters at a place in a text
REPLACEB(old_text, start_num, num_bytes, new_text) The same, counted in bytes
REPT(text, number_times) Repeats a text
RIGHT(text, [num_chars]) The last characters
RIGHTB(text, [num_bytes]) The last characters, counted in bytes
SEARCH(find_text, within_text, [start_num]) Where a text is in another; it may have wildcards
SEARCHB(find_text, within_text, [start_num]) The same, counted in bytes
SUBSTITUTE(text, old_text, new_text, [instance_num]) Replaces one text by another
T(value) The value if it is text, else nothing
TEXT(value, format_text) A number as text, in a number format
TEXTAFTER(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found]) What comes after a delimiter
TEXTBEFORE(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found]) What comes before a delimiter
TEXTJOIN(delimiter, ignore_empty, text1, [text2], …) Joins texts with something between them
TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with]) Splits a text into columns and rows
TRIM(text) Text without the spaces around it, and single ones inside
UNICHAR(number) The Unicode character with a number
UNICODE(text) The Unicode number of the first character
UPPER(text) Text in upper case
VALUE(text) The number a text stands for
VALUETOTEXT(value, [format]) Any value as text

# Date and time
DATE(year, month, day) A date of its parts
DATEDIF(start_date, end_date, unit) Whole years, months or days between two dates
DATEVALUE(date_text) The date a text stands for
DAY(serial_number) The day of the month
DAYS(end_date, start_date) How many days are between two dates
DAYS360(start_date, end_date, [method]) The same, in a year of 360 days
EDATE(start_date, months) The date some months later
EOMONTH(start_date, months) The last day of the month some months later
HOUR(serial_number) The hour, from 0 to 23
ISOWEEKNUM(date) The week of the year, by the ISO standard
MINUTE(serial_number) The minute
MONTH(serial_number) The month, from 1 to 12
NETWORKDAYS(start_date, end_date, [holidays]) How many working days are between two dates
NETWORKDAYS.INTL(start_date, end_date, [weekend], [holidays]) The same, with other weekends
NOW() The date and time now
SECOND(serial_number) The second
TIME(hour, minute, second) A time of its parts
TIMEVALUE(time_text) The time a text stands for
TODAY() The date today
WEEKDAY(serial_number, [return_type]) The day of the week as a number
WEEKNUM(serial_number, [return_type]) The week of the year
WORKDAY(start_date, days, [holidays]) The date some working days later
WORKDAY.INTL(start_date, days, [weekend], [holidays]) The same, with other weekends
YEAR(serial_number) The year
YEARFRAC(start_date, end_date, [basis]) The time between two dates in years

# Logic
AND(logical1, [logical2], …) Whether all are true
BYCOL(array, lambda) Applies a lambda to each column
BYROW(array, lambda) Applies a lambda to each row
FALSE() FALSE
IF(logical_test, [value_if_true], [value_if_false]) One value or another, depending on a condition
IFERROR(value, value_if_error) A value, or another if it is an error
IFNA(value, value_if_na) A value, or another if it is #N/A
IFS(logical_test1, value_if_true1, [logical_test2], [value_if_true2], …2) The value behind the first condition that is true
LAMBDA([parameter1], …, calculation) A function of one's own
LET(name1, name_value1, calculation_or_name2, [name_value2], [calculation_or_name3], …2) Names values inside of a formula
MAKEARRAY(rows, columns, lambda) An array that a lambda computes
MAP(array, lambda_or_array2, [lambda_or_array3], …) Applies a lambda to each value
NOT(logical) TRUE if it is false
OR(logical1, [logical2], …) Whether one of them is true
REDUCE([initial_value], array, lambda) What a lambda adds up from each value
SCAN([initial_value], array, lambda) The same, with every step
SWITCH(expression, value1, result1, [default_or_value2], [result2], …2) The result next to the value that is the same
TRUE() TRUE
XOR(logical1, [logical2], …) Whether an odd number of them is true

# Information
CELL(info_type, [reference]) Something about a cell: where it is, its format, what it holds
ERROR.TYPE(error_val) The number of an error
INFO(type_text) Something about the application
ISBLANK(value) Whether a cell is empty
ISERR(value) Whether it is an error, but not #N/A
ISERROR(value) Whether it is an error
ISEVEN(number) Whether a number is even
ISFORMULA(reference) Whether there is a formula in a cell
ISLOGICAL(value) Whether it is TRUE or FALSE
ISNA(value) Whether it is #N/A
ISNONTEXT(value) Whether it is no text
ISNUMBER(value) Whether it is a number
ISODD(number) Whether a number is odd
ISOMITTED(argument) Whether an argument of a LAMBDA was left out
ISREF(value) Whether it is a reference
ISTEXT(value) Whether it is text
N(value) The value as a number
NA() The error #N/A
SHEET([value]) The number of a sheet
SHEETS([reference]) How many sheets there are
STOCKHISTORY(stock, start_date, [end_date], [interval], [headers], [property1], …) Prices of a security, from the web
TYPE(value) The kind of a value as a number

# Compatibility
CONCATENATE(text1, [text2], …) Joins texts
DATESTRING(serial_number) A date as text
JIS(text) Narrow letters as wide ones
USDOLLAR(number, [decimals]) A number as text, as an amount of dollars

# Web
COPILOT(prompt_part1, [context1], …2) What a language model answers
DETECTLANGUAGE(text) The language of a text, from the web
ENCODEURL(text) Text as it stands in a web address
FILTERXML(xml, xpath) Parts of an XML document
IMPORTCSV(path, [skip_rows], [take_rows], [locale]) A file with values between commas
IMPORTTEXT(path, [delimiter], [skip_rows], [take_rows], [encoding], [locale]) A text file
TRANSLATE(text, [source_language], [target_language]) Text in another language, from the web
WEBSERVICE(url) What a web service answers

# Cube
CUBEKPIMEMBER(connection, kpi_name, kpi_property, [caption]) A key performance indicator of a cube
CUBEMEMBER(connection, member_expression, [caption]) A member of a cube
CUBEMEMBERPROPERTY(connection, member_expression, property) A property of a member
CUBERANKEDMEMBER(connection, set_expression, rank, [caption]) The n-th member of a set
CUBESET(connection, set_expression, [caption], [sort_order], [sort_by]) A set of members
CUBESETCOUNT(set) How many members a set has
CUBEVALUE(connection, [member_expression1], …) A value of a cube

# LibreOffice
CURRENT() The value of the formula so far
DAYSINMONTH(date) How many days the month has
DAYSINYEAR(date) How many days the year has
EASTERSUNDAY(year) The date of Easter
ERRORTYPE(value) The number LibreOffice has for an error
FORMULA(reference) The formula of a cell as text
ISLEAPYEAR(date) Whether the year has a 29 February
MONTHS(start_date, end_date, type) Months between two dates
NETWORKDAYS_EXCEL2003(start_date, end_date, [holidays]) How many working days are between two dates
REGEX(text, expression, [replacement], [flags_or_occurrence]) Finds or replaces with a regular expression
ROT13(text) Every letter moved by 13 places
STYLE(style, [time], [style2]) Gives the cell a style; always 0
WEEKNUM_EXCEL2003(date, [mode]) The week of the year
WEEKNUM_OOO(date, mode) The week of the year
WEEKS(start_date, end_date, type) Weeks between two dates
WEEKSINYEAR(date) How many weeks the year has
YEARS(start_date, end_date, type) Years between two dates
`;
