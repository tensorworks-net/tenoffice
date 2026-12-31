// Visio currencies are signed 64-bit amounts in ten-thousandths. A string input to CY can specify
// all 19 digits, beyond the precision of a JS number. Calculations round once, after the operation.
export interface Currency {
  readonly amount: bigint;
  readonly currency: string;
}

// Visio's vCurrency numbers (MS-VSDX 2.5.9.2), including obsolete currencies. IDs 2–9 and 51–55 are unused.
const CODES = [
  'SYS', 'XXX', ...Array<string>(8),
  ...'EUR USD ATS AUD BEF CAD CHF CNY DEM DKK ESP FIM FRF GBP GRD HKD HUF IDR IEP ILS ITL JPY KRW LUF MXN MYR NLG NOK NZD PHP PLZ PTE ROL RUR SEK SGD THB TWD XEU YUN ZAR'.split(' '),
  ...Array<string>(5),
  ...'ARS BMD BOB BRR BSD CLP COP CRC CZK DOP ECS EGP HNL INR JMD JOD KWD MOP NIO PAB PEN PKR PYG SAR SIT SKK SVC TRY TTD UYU VEB VND BRL PLN RUB YUM BYB UAH'.split(' '),
  ...'AFA ALL DZD ADP AOA XCD AMD AWG AZM BHD BDT BBD BYR BZD XOF BTN BAM BWP BND BGL BGN BIF KHR XAF CVE KYD KMF CDF HRK CUP CYP DJF ERN TPE EEK ETB FKP FJD XPF'.split(' '),
  ...'GMD GEL GHC GIP GTQ GNF GWP GYD HTG ISK IRR IQD KZT KES KPW KGS LAK LVL LBP LSL LRD LYD LTL MKD MGF MWK MVR MTL MRO MUR MDL MNT MAD MZM MMK NAD NPR ANG NGN'.split(' '),
  ...'OMR PGK QAR RWF SHP WST STD SCR SLL SBD SOS LKR SDD SRG SZL SYP TJR TJS TZS TOP TND TMM UGX AED UZS VUV YER ZMK ZWD VEF MGA RSD CSD'.split(' '),
];
const KNOWN = new Set(CODES);
const LIMIT = 1n << 63n, SCALE = 10_000n;

function codeOf(id: string | number): string | undefined {
  if (typeof id === 'number') return id === -1 ? 'SYS' : CODES[id];
  const code = id.toUpperCase();
  return KNOWN.has(code) ? code : undefined;
}

// Keep scalars exact until the last step. For example, 0.00001 times $100,000 is $1.
function partsOf(value: Currency | string | number): readonly [bigint, bigint] | undefined {
  if (typeof value === 'object') return [value.amount, SCALE];
  const text = String(value).trim();
  if (text.length > 64) return undefined;
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[Ee]([+-]?\d{1,3}))?$/.exec(text);
  if (!match) return undefined;
  const places = (match[3]?.length ?? 0) - Number(match[4] ?? 0), amount = BigInt(match[1]! + match[2]! + (match[3] ?? ''));
  return places > 0 ? [amount, 10n ** BigInt(places)] : [amount * 10n ** BigInt(-places), 1n];
}

function rounded(top: bigint, bottom: bigint, currency: string): Currency | undefined {
  if (!bottom) return undefined;
  const signed = (top < 0n) !== (bottom < 0n), scaled = (top < 0n ? -top : top) * SCALE, by = bottom < 0n ? -bottom : bottom;
  const whole = scaled / by, twice = scaled % by * 2n, up = twice > by || (twice === by && whole % 2n !== 0n);
  const amount = (up ? whole + 1n : whole) * (signed ? -1n : 1n);
  return amount >= -LIMIT && amount < LIMIT ? { amount, currency } : undefined;
}

export function currencyOf(value: string | number, id: string | number = -1): Currency | undefined {
  const currency = codeOf(id), parts = currency && partsOf(value);
  return currency && parts ? rounded(parts[0], parts[1], currency) : undefined;
}

// Binary ShapeSheet cells already count ten-thousandths. Keep the signed
// amount exact instead of dividing through a floating-point number.
export function scaledCurrency(amount: bigint, id: number): Currency | undefined {
  const currency = codeOf(id);
  return currency && amount >= -LIMIT && amount < LIMIT ? { amount, currency } : undefined;
}

export function storedCurrency(value: string | number): Currency | undefined {
  if (typeof value === 'number') return currencyOf(value);
  const code = /[A-Za-z]{3}$/.exec(value)?.[0];
  return code ? currencyOf(value.slice(0, -3), code) : currencyOf(value);
}

export function currencyText({ amount, currency }: Currency): string {
  const digits = String(amount < 0n ? -amount : amount).padStart(5, '0');
  return `${amount < 0n ? '-' : ''}${digits.slice(0, -4)}.${digits.slice(-4)}${currency}`;
}

export function currencyResult(operator: '+' | '-' | '*' | '/', left: Currency | number, right: Currency | number): Currency | undefined {
  const first = typeof left === 'number' ? 'XXX' : left.currency, second = typeof right === 'number' ? 'XXX' : right.currency;
  if (first !== second && first !== 'XXX' && second !== 'XXX') return undefined;
  const currency = first === 'XXX' ? second : first, lhs = partsOf(left), rhs = partsOf(right);
  if (!lhs || !rhs) return undefined;
  const [a, b] = lhs, [c, d] = rhs;
  switch (operator) {
    case '+': return rounded(a * d + b * c, b * d, currency);
    case '-': return rounded(a * d - b * c, b * d, currency);
    case '*': return rounded(a * c, b * d, currency);
    case '/': return rounded(a * d, b * c, currency);
  }
}
