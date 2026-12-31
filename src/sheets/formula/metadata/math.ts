// What `index.ts` tells about functions that compute with numbers.
export const TABLE = `
# Math
ABS(number) The size of a number, without its sign
AGGREGATE(function_num, options, ref1, [ref2], …) A total, average, rank … that can leave out hidden rows and errors
ARABIC(text) The number that a Roman numeral stands for
BASE(number, radix, [min_length]) A number as text in another base
CEILING.MATH(number, [significance], [mode]) Rounds up to a multiple
CEILING.PRECISE(number, [significance]) Rounds up to a multiple, whatever its sign
COMBIN(number, number_chosen) In how many ways some can be chosen out of more
COMBINA(number, number_chosen) The same, if one can be chosen more than once
DECIMAL(text, radix) The number that a text in another base stands for
DEGREES(angle) Radians in degrees
EVEN(number) Rounds away from zero to an even number
EXP(number) e to the power of a number
FACT(number) The factorial: 1 × 2 × … × number
FACTDOUBLE(number) The product of every other number down from this one
FLOOR.MATH(number, [significance], [mode]) Rounds down to a multiple
FLOOR.PRECISE(number, [significance]) Rounds down to a multiple, whatever its sign
GCD(number1, [number2], …) The greatest number that divides all of them
INT(number) Rounds down to a whole number
ISO.CEILING(number, [significance]) Rounds up to a multiple, whatever its sign
LCM(number1, [number2], …) The least number that all of them divide
LN(number) The natural logarithm
LOG(number, [base]) The logarithm to a base, 10 if there is none
LOG10(number) The logarithm to base 10
MDETERM(array) The determinant of a matrix
MINVERSE(array) The inverse of a matrix
MMULT(array1, array2) The product of two matrices
MOD(number, divisor) What is left after dividing
MROUND(number, multiple) Rounds to the nearest multiple
MULTINOMIAL(number1, [number2], …) The factorial of a sum by the product of the factorials
MUNIT(dimension) The identity matrix of a size
ODD(number) Rounds away from zero to an odd number
PERCENTOF(data_subset, data_all) The share that part of the data has in all of it
PI() 3.14159265358979
POWER(number, power) A number to a power
PRODUCT(number1, [number2], …) Multiplies numbers
QUOTIENT(numerator, denominator) The whole part of a division
RADIANS(angle) Degrees in radians
RAND() A random number from 0 to 1
RANDARRAY([rows], [columns], [min], [max], [integer]) An array of random numbers
RANDBETWEEN(bottom, top) A random whole number between two others
ROMAN(number, [form]) A number as a Roman numeral
ROUND(number, num_digits) Rounds to a number of digits
ROUNDDOWN(number, num_digits) Rounds toward zero
ROUNDUP(number, num_digits) Rounds away from zero
SEQUENCE(rows, [columns], [start], [step]) Numbers that follow each other, as an array
SERIESSUM(x, n, m, coefficients) The sum of a power series
SIGN(number) 1, 0 or -1
SQRT(number) The square root
SQRTPI(number) The square root of a number times pi
SUBTOTAL(function_num, ref1, [ref2], …) A total, average … of what a filter shows, without other subtotals
SUM(number1, [number2], …) Adds numbers
SUMIF(range, criteria, [sum_range]) Adds the cells that meet a condition
SUMIFS(sum_range, criteria_range1, criteria1, [criteria_range2], [criteria2], …2) Adds the cells that meet several conditions
SUMPRODUCT(array1, [array2], …) Multiplies what is at the same place, and adds that up
SUMSQ(number1, [number2], …) Adds the squares of numbers
SUMX2MY2(array_x, array_y) Adds the differences of squares: x² − y²
SUMX2PY2(array_x, array_y) Adds the sums of squares: x² + y²
SUMXMY2(array_x, array_y) Adds the squares of differences: (x − y)²
TRUNC(number, [num_digits]) Cuts off digits

# Trigonometry
ACOS(number) The angle with this cosine, in radians
ACOSH(number) The number with this hyperbolic cosine
ACOT(number) The angle with this cotangent, in radians
ACOTH(number) The number with this hyperbolic cotangent
ASIN(number) The angle with this sine, in radians
ASINH(number) The number with this hyperbolic sine
ATAN(number) The angle with this tangent, in radians
ATAN2(x_num, y_num) The angle at which a point lies, in radians
ATANH(number) The number with this hyperbolic tangent
COS(number) The cosine of an angle
COSH(number) The hyperbolic cosine
COT(number) The cotangent of an angle
COTH(number) The hyperbolic cotangent
CSC(number) The cosecant of an angle
CSCH(number) The hyperbolic cosecant
SEC(number) The secant of an angle
SECH(number) The hyperbolic secant
SIN(number) The sine of an angle
SINH(number) The hyperbolic sine
TAN(number) The tangent of an angle
TANH(number) The hyperbolic tangent

# Engineering
BESSELI(x, n) The modified Bessel function of the first kind
BESSELJ(x, n) The Bessel function of the first kind
BESSELK(x, n) The modified Bessel function of the second kind
BESSELY(x, n) The Bessel function of the second kind
BIN2DEC(number) From binary to decimal
BIN2HEX(number, [places]) From binary to hexadecimal
BIN2OCT(number, [places]) From binary to octal
BITAND(number1, number2) The bits that both numbers have
BITLSHIFT(number, shift_amount) Moves the bits to the left
BITOR(number1, number2) The bits that either number has
BITRSHIFT(number, shift_amount) Moves the bits to the right
BITXOR(number1, number2) The bits that only one of the numbers has
COMPLEX(real_num, i_num, [suffix]) A complex number of its two parts
CONVERT(number, from_unit, to_unit) From one unit to another
DEC2BIN(number, [places]) From decimal to binary
DEC2HEX(number, [places]) From decimal to hexadecimal
DEC2OCT(number, [places]) From decimal to octal
DELTA(number1, [number2]) 1 if two numbers are the same, else 0
ERF(lower_limit, [upper_limit]) The error function
ERF.PRECISE(x) The error function from 0 to x
ERFC(x) 1 minus the error function
ERFC.PRECISE(x) 1 minus the error function
GESTEP(number, [step]) 1 if a number reaches a threshold, else 0
HEX2BIN(number, [places]) From hexadecimal to binary
HEX2DEC(number) From hexadecimal to decimal
HEX2OCT(number, [places]) From hexadecimal to octal
IMABS(inumber) The size of a complex number
IMAGINARY(inumber) The imaginary part of a complex number
IMARGUMENT(inumber) The angle of a complex number
IMCONJUGATE(inumber) The complex conjugate
IMCOS(inumber) The cosine of a complex number
IMCOSH(inumber) The hyperbolic cosine of a complex number
IMCOT(inumber) The cotangent of a complex number
IMCSC(inumber) The cosecant of a complex number
IMCSCH(inumber) The hyperbolic cosecant of a complex number
IMDIV(inumber1, inumber2) Divides two complex numbers
IMEXP(inumber) e to the power of a complex number
IMLN(inumber) The natural logarithm of a complex number
IMLOG10(inumber) The logarithm of a complex number to base 10
IMLOG2(inumber) The logarithm of a complex number to base 2
IMPOWER(inumber, number) A complex number to a power
IMPRODUCT(inumber1, [inumber2], …) Multiplies complex numbers
IMREAL(inumber) The real part of a complex number
IMSEC(inumber) The secant of a complex number
IMSECH(inumber) The hyperbolic secant of a complex number
IMSIN(inumber) The sine of a complex number
IMSINH(inumber) The hyperbolic sine of a complex number
IMSQRT(inumber) The square root of a complex number
IMSUB(inumber1, inumber2) Subtracts one complex number from another
IMSUM(inumber1, [inumber2], …) Adds complex numbers
IMTAN(inumber) The tangent of a complex number
OCT2BIN(number, [places]) From octal to binary
OCT2DEC(number) From octal to decimal
OCT2HEX(number, [places]) From octal to hexadecimal

# Compatibility
CEILING(number, significance) Rounds away from zero to a multiple
FLOOR(number, significance) Rounds toward zero to a multiple

# LibreOffice
CEILING.XCL(number, significance) Rounds away from zero to a multiple, as Excel's CEILING
COLOR(red, green, blue, [alpha]) A color as one number
CONVERT_OOO(number, source, target) Between euros and one currency they replaced
FLOOR.XCL(number, significance) Rounds toward zero to a multiple, as Excel's FLOOR
RAND.NV() A random number that stays until all is calculated again
RANDBETWEEN.NV(bottom, top) A random whole number that stays until all is calculated again
RAWSUBTRACT(minuend, subtrahend1, [subtrahend2], …) Subtracts without taking very small results for 0
ROUNDSIG(number, digits) Rounds to a number of significant digits
`;
