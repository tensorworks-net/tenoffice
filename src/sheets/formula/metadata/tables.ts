// What `index.ts` tells about functions for looking things up and for money.
export const TABLE = `
# Lookup
ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text]) The name of a cell as text
AREAS(reference) How many areas a reference has
CHOOSE(index_num, value1, [value2], …) The value with a number
CHOOSECOLS(array, col_num1, [col_num2], …) Some columns of an array
CHOOSEROWS(array, row_num1, [row_num2], …) Some rows of an array
COLUMN([reference]) The number of a column
COLUMNS(array) How many columns there are
DROP(array, rows, [columns]) An array without its first or last rows and columns
EXPAND(array, rows, [columns], [pad_with]) An array made larger
FILTER(array, include, [if_empty]) The rows or columns that meet a condition
FORMULATEXT(reference) The formula of a cell as text
GETPIVOTDATA(data_field, pivot_table, [field1], [item1], …2) A value of a pivot table
GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array], [field_relationship]) Totals by group
HLOOKUP(lookup_value, table_array, row_index_num, [range_lookup]) Looks in the first row and gives what is below
HSTACK(array1, [array2], …) Puts arrays next to each other
HYPERLINK(link_location, [friendly_name]) A link
IMAGE(source, [alt_text], [sizing], [height], [width]) A picture from the web
INDEX(array, [row_num], [column_num], [area_num]) What is at a place in a range
INDIRECT(ref_text, [a1]) The cells that a text names
LOOKUP(lookup_value, lookup_vector, [result_vector]) Looks in a sorted list
MATCH(lookup_value, lookup_array, [match_type]) The place of a value in a list
OFFSET(reference, rows, cols, [height], [width]) Cells some way from others
PIVOTBY(row_fields, col_fields, values, function, [field_headers], [row_total_depth], [row_sort_order], [col_total_depth], [col_sort_order], [filter_array], [relative_to]) Totals by group, in rows and columns
ROW([reference]) The number of a row
ROWS(array) How many rows there are
RTD(prog_id, server, topic1, [topic2], …) Data from a program, while it changes
SORT(array, [sort_index], [sort_order], [by_col]) An array in order
SORTBY(array, by_array1, [sort_order1], [by_array2], [sort_order2], …2) An array in the order of others
TAKE(array, rows, [columns]) The first or last rows and columns
TOCOL(array, [ignore], [scan_by_column]) An array as one column
TOROW(array, [ignore], [scan_by_column]) An array as one row
TRANSPOSE(array) Rows as columns
TRIMRANGE(range, [trim_rows], [trim_cols]) A range without the empty rows and columns around it
UNIQUE(array, [by_col], [exactly_once]) Every different value once
VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup]) Looks in the first column and gives what is next to it
VSTACK(array1, [array2], …) Puts arrays below each other
WRAPCOLS(vector, wrap_count, [pad_with]) A list as columns of a length
WRAPROWS(vector, wrap_count, [pad_with]) A list as rows of a length
XLOOKUP(lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode]) Looks in one range and gives what is in another
XMATCH(lookup_value, lookup_array, [match_mode], [search_mode]) The place of a value in a list

# Finance
ACCRINT(issue, first_interest, settlement, rate, par, frequency, [basis], [calc_method]) Interest that has come up on a security
ACCRINTM(issue, settlement, rate, par, [basis]) The same, if interest is paid at maturity
AMORDEGRC(cost, date_purchased, first_period, salvage, period, rate, [basis]) French depreciation, faster at first
AMORLINC(cost, date_purchased, first_period, salvage, period, rate, [basis]) French depreciation, even
COUPDAYBS(settlement, maturity, frequency, [basis]) Days from the last coupon to the settlement
COUPDAYS(settlement, maturity, frequency, [basis]) Days of the coupon period with the settlement
COUPDAYSNC(settlement, maturity, frequency, [basis]) Days from the settlement to the next coupon
COUPNCD(settlement, maturity, frequency, [basis]) The next coupon date
COUPNUM(settlement, maturity, frequency, [basis]) How many coupons are left
COUPPCD(settlement, maturity, frequency, [basis]) The last coupon date
CUMIPMT(rate, nper, pv, start_period, end_period, type) Interest paid between two periods
CUMPRINC(rate, nper, pv, start_period, end_period, type) What is paid back between two periods
DB(cost, salvage, life, period, [month]) Depreciation at a fixed rate
DDB(cost, salvage, life, period, [factor]) Depreciation at twice the even rate, or another multiple
DISC(settlement, maturity, pr, redemption, [basis]) The discount rate of a security
DOLLARDE(fractional_dollar, fraction) A price in fractions as a decimal number
DOLLARFR(decimal_dollar, fraction) A decimal price in fractions
DURATION(settlement, maturity, coupon, yld, frequency, [basis]) The Macaulay duration
EFFECT(nominal_rate, npery) The effective interest rate of a year
FV(rate, nper, pmt, [pv], [type]) What regular payments come to
FVSCHEDULE(principal, schedule) What an amount comes to at changing rates
INTRATE(settlement, maturity, investment, redemption, [basis]) The interest rate of a security
IPMT(rate, per, nper, pv, [fv], [type]) The interest in one payment
IRR(values, [guess]) The rate at which payments are worth nothing in sum
ISPMT(rate, per, nper, pv) The interest in a period, if equal parts are paid back
MDURATION(settlement, maturity, coupon, yld, frequency, [basis]) The modified duration
MIRR(values, finance_rate, reinvest_rate) The internal rate of return with other rates for loans and gains
NOMINAL(effect_rate, npery) The nominal interest rate of a year
NPER(rate, pmt, pv, [fv], [type]) How many payments it takes
NPV(rate, value1, [value2], …) What later payments are worth now
ODDFPRICE(settlement, maturity, issue, first_coupon, rate, yld, redemption, frequency, [basis]) The price of a security with an odd first period
ODDFYIELD(settlement, maturity, issue, first_coupon, rate, pr, redemption, frequency, [basis]) The yield of a security with an odd first period
ODDLPRICE(settlement, maturity, last_interest, rate, yld, redemption, frequency, [basis]) The price of a security with an odd last period
ODDLYIELD(settlement, maturity, last_interest, rate, pr, redemption, frequency, [basis]) The yield of a security with an odd last period
PDURATION(rate, pv, fv) How many periods an amount takes to become another
PMT(rate, nper, pv, [fv], [type]) The payment for a loan
PPMT(rate, per, nper, pv, [fv], [type]) What one payment pays back
PRICE(settlement, maturity, rate, yld, redemption, frequency, [basis]) The price of a security that pays interest
PRICEDISC(settlement, maturity, discount, redemption, [basis]) The price of a discounted security
PRICEMAT(settlement, maturity, issue, rate, yld, [basis]) The price of a security that pays interest at maturity
PV(rate, nper, pmt, [fv], [type]) What regular payments are worth now
RATE(nper, pmt, pv, [fv], [type], [guess]) The interest rate of regular payments
RECEIVED(settlement, maturity, investment, discount, [basis]) What a security pays at maturity
RRI(nper, pv, fv) The rate at which an amount becomes another
SLN(cost, salvage, life) Even depreciation
SYD(cost, salvage, life, per) Depreciation by the sum of the years' digits
TBILLEQ(settlement, maturity, discount) The bond-equivalent yield of a Treasury bill
TBILLPRICE(settlement, maturity, discount) The price of a Treasury bill
TBILLYIELD(settlement, maturity, pr) The yield of a Treasury bill
VDB(cost, salvage, life, start_period, end_period, [factor], [no_switch]) Depreciation between two periods
XIRR(values, dates, [guess]) The internal rate of return of payments at any dates
XNPV(rate, values, dates) What payments at any dates are worth now
YIELD(settlement, maturity, rate, pr, redemption, frequency, [basis]) The yield of a security that pays interest
YIELDDISC(settlement, maturity, pr, redemption, [basis]) The yield of a discounted security
YIELDMAT(settlement, maturity, issue, rate, pr, [basis]) The yield of a security that pays interest at maturity

# Compatibility
CALL(register_id, [argument1], …) Calls a procedure of a library
EUROCONVERT(number, source, target, [full_precision], [triangulation_precision]) Between the currencies that the euro replaced
REGISTER.ID(module_text, procedure, [type_text]) The number of a procedure of a library
SQL.REQUEST(connection, [output_ref], [driver_prompt], [query_text], [col_names_logical]) What a database answers

# LibreOffice
CUMIPMT_ADD(rate, nper, pv, start_period, end_period, type) Interest paid between two periods
CUMPRINC_ADD(rate, nper, pv, start_period, end_period, type) What is paid back between two periods
DDE(server, topic, item, [mode]) Data from another program
EFFECT_ADD(nominal_rate, npery) The effective interest rate of a year
MULTIPLE.OPERATIONS(formula_cell, input_cell1, value1, …2) What a cell would show with other values in the cells it uses
NOMINAL_ADD(effect_rate, npery) The nominal interest rate of a year
OPT_BARRIER(spot, volatility, rate, foreign_rate, maturity, strike, lower_barrier, upper_barrier, rebate, put_call, in_out, barrier_monitoring, [greek]) The price of an option with barriers
OPT_PROB_HIT(spot, volatility, drift, maturity, lower_barrier, upper_barrier) The chance that a price hits a barrier
OPT_PROB_INMONEY(spot, volatility, drift, maturity, lower_barrier, upper_barrier, [strike], [put_call]) The chance that an option ends in the money
OPT_TOUCH(spot, volatility, rate, foreign_rate, maturity, lower_barrier, upper_barrier, foreign_domestic, in_out, barrier_monitoring, [greek]) The price of an option that pays if a barrier is hit
`;
