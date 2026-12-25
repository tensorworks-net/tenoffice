// Formats that Office's HTML and SpreadsheetML 2003 call by a name instead of their code.
const NAMED = {
  'General Date': 'm/d/yyyy h:mm',
  'Long Date': '[$-F800]dddd, mmmm dd, yyyy',
  'Medium Date': 'd-mmm-yy',
  'Short Date': 'm/d/yyyy',
  'Long Time': 'h:mm:ss AM/PM',
  'Medium Time': 'h:mm AM/PM',
  'Short Time': 'h:mm',
  'Currency': '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  'Euro Currency': '[$€-2] #,##0.00_);[Red]\\([$€-2] #,##0.00\\)',
  'Fixed': '0.00',
  'Standard': '#,##0.00',
  'Percent': '0.00%',
  'Scientific': '0.00E+00',
  'Yes/No': '"Yes";"Yes";"No"',
  'True/False': '"True";"True";"False"',
  'On/Off': '"On";"On";"Off"',
};
const CODES = new Map(Object.entries(NAMED).map(([name, code]) => [name.toLowerCase(), code]));
const NAMES = new Map(Object.entries(NAMED).map(([name, code]) => [code, name]));

export const namedCode = (name: string): string => CODES.get(name.toLowerCase()) ?? name;
export const codeName = (code: string): string => NAMES.get(code) ?? code;
