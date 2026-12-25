// What `index.ts` tells about statistical functions and those that look at a table's rows by condition.
export const TABLE = `
# Statistics
AVEDEV(number1, [number2], …) The average distance from the average
AVERAGE(number1, [number2], …) The average
AVERAGEA(value1, [value2], …) The average; text counts as 0 and TRUE as 1
AVERAGEIF(range, criteria, [average_range]) The average of the cells that meet a condition
AVERAGEIFS(average_range, criteria_range1, criteria1, [criteria_range2], [criteria2], …2) The average of the cells that meet several conditions
BETA.DIST(x, alpha, beta, cumulative, [A], [B]) The beta distribution
BETA.INV(probability, alpha, beta, [A], [B]) The value at a probability of the beta distribution
BINOM.DIST(number_s, trials, probability_s, cumulative) The chance of a number of successes
BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2]) The chance of a number of successes, or of a range of them
BINOM.INV(trials, probability_s, alpha) The least number of successes at which a probability is reached
CHISQ.DIST(x, deg_freedom, cumulative) The chi-squared distribution
CHISQ.DIST.RT(x, deg_freedom) The right tail of the chi-squared distribution
CHISQ.INV(probability, deg_freedom) The value at a probability of the chi-squared distribution
CHISQ.INV.RT(probability, deg_freedom) The value at a probability of its right tail
CHISQ.TEST(actual_range, expected_range) Whether counts are as expected
CONFIDENCE.NORM(alpha, standard_dev, size) How far off an average may be, by the normal distribution
CONFIDENCE.T(alpha, standard_dev, size) How far off an average may be, by Student's t-distribution
CORREL(array1, array2) How closely two lists go together, from -1 to 1
COUNT(value1, [value2], …) How many numbers there are
COUNTA(value1, [value2], …) How many cells are not empty
COUNTBLANK(range) How many cells are empty
COUNTIF(range, criteria) How many cells meet a condition
COUNTIFS(criteria_range1, criteria1, [criteria_range2], [criteria2], …2) How many cells meet several conditions
COVARIANCE.P(array1, array2) The covariance of a population
COVARIANCE.S(array1, array2) The covariance of a sample
DEVSQ(number1, [number2], …) The sum of the squared distances from the average
EXPON.DIST(x, lambda, cumulative) The exponential distribution
F.DIST(x, deg_freedom1, deg_freedom2, cumulative) The F-distribution
F.DIST.RT(x, deg_freedom1, deg_freedom2) The right tail of the F-distribution
F.INV(probability, deg_freedom1, deg_freedom2) The value at a probability of the F-distribution
F.INV.RT(probability, deg_freedom1, deg_freedom2) The value at a probability of its right tail
F.TEST(array1, array2) Whether two samples vary as much as each other
FISHER(x) The Fisher transformation
FISHERINV(y) The inverse of the Fisher transformation
FORECAST.ETS(target_date, values, timeline, [seasonality], [data_completion], [aggregation]) What a series with a trend and seasons comes to
FORECAST.ETS.CONFINT(target_date, values, timeline, [confidence_level], [seasonality], [data_completion], [aggregation]) How far off such a forecast may be
FORECAST.ETS.SEASONALITY(values, timeline, [data_completion], [aggregation]) How long the seasons in a series are
FORECAST.ETS.STAT(values, timeline, statistic_type, [seasonality], [data_completion], [aggregation]) How well a series can be forecast
FORECAST.LINEAR(x, known_y's, known_x's) The value at x on the line through known points
FREQUENCY(data_array, bins_array) How many values fall into each interval
GAMMA(x) The gamma function
GAMMA.DIST(x, alpha, beta, cumulative) The gamma distribution
GAMMA.INV(probability, alpha, beta) The value at a probability of the gamma distribution
GAMMALN(x) The logarithm of the gamma function
GAMMALN.PRECISE(x) The logarithm of the gamma function
GAUSS(z) The chance to be between the average and z standard deviations from it
GEOMEAN(number1, [number2], …) The geometric mean
GROWTH(known_y's, [known_x's], [new_x's], [const]) Values on the exponential curve through known points
HARMEAN(number1, [number2], …) The harmonic mean
HYPGEOM.DIST(sample_s, number_sample, population_s, number_pop, cumulative) The chance of successes in a sample that is not put back
INTERCEPT(known_y's, known_x's) Where the line through known points meets the y-axis
KURT(number1, [number2], …) How peaked a distribution is
LARGE(array, k) The k-th largest value
LINEST(known_y's, [known_x's], [const], [stats]) The line that fits known points best, and statistics on it
LOGEST(known_y's, [known_x's], [const], [stats]) The exponential curve that fits known points best
LOGNORM.DIST(x, mean, standard_dev, cumulative) The lognormal distribution
LOGNORM.INV(probability, mean, standard_dev) The value at a probability of the lognormal distribution
MAX(number1, [number2], …) The largest number
MAXA(value1, [value2], …) The largest value; text counts as 0 and TRUE as 1
MAXIFS(max_range, criteria_range1, criteria1, [criteria_range2], [criteria2], …2) The largest of the cells that meet conditions
MEDIAN(number1, [number2], …) The number in the middle
MIN(number1, [number2], …) The smallest number
MINA(value1, [value2], …) The smallest value; text counts as 0 and TRUE as 1
MINIFS(min_range, criteria_range1, criteria1, [criteria_range2], [criteria2], …2) The smallest of the cells that meet conditions
MODE.MULT(number1, [number2], …) The values that occur most, as an array
MODE.SNGL(number1, [number2], …) The value that occurs most
NEGBINOM.DIST(number_f, number_s, probability_s, cumulative) The chance of failures before a number of successes
NORM.DIST(x, mean, standard_dev, cumulative) The normal distribution
NORM.INV(probability, mean, standard_dev) The value at a probability of the normal distribution
NORM.S.DIST(z, cumulative) The standard normal distribution
NORM.S.INV(probability) The value at a probability of the standard normal distribution
PEARSON(array1, array2) How closely two lists go together, from -1 to 1
PERCENTILE.EXC(array, k) The value below which a share of the data lies, without the ends
PERCENTILE.INC(array, k) The value below which a share of the data lies
PERCENTRANK.EXC(array, x, [significance]) Which share of the data lies below a value, without the ends
PERCENTRANK.INC(array, x, [significance]) Which share of the data lies below a value
PERMUT(number, number_chosen) In how many orders some can be chosen out of more
PERMUTATIONA(number, number_chosen) The same, if one can be chosen more than once
PHI(x) The density of the standard normal distribution
POISSON.DIST(x, mean, cumulative) The chance of a number of events
PROB(x_range, prob_range, lower_limit, [upper_limit]) The chance that a value lies between limits
QUARTILE.EXC(array, quart) A quartile, without the ends
QUARTILE.INC(array, quart) A quartile
RANK.AVG(number, ref, [order]) The place of a number among others; the same ones share an average
RANK.EQ(number, ref, [order]) The place of a number among others
RSQ(known_y's, known_x's) The square of the correlation
SKEW(number1, [number2], …) How lopsided a distribution is, from a sample
SKEW.P(number1, [number2], …) How lopsided the distribution of a population is
SLOPE(known_y's, known_x's) The slope of the line through known points
SMALL(array, k) The k-th smallest value
STANDARDIZE(x, mean, standard_dev) How many standard deviations a value is from the mean
STDEV.P(number1, [number2], …) The standard deviation of a population
STDEV.S(number1, [number2], …) The standard deviation, from a sample
STDEVA(value1, [value2], …) The same; text counts as 0 and TRUE as 1
STDEVPA(value1, [value2], …) The standard deviation of a population; text counts as 0 and TRUE as 1
STEYX(known_y's, known_x's) How far off the line through known points is
T.DIST(x, deg_freedom, cumulative) Student's t-distribution
T.DIST.2T(x, deg_freedom) Both tails of Student's t-distribution
T.DIST.RT(x, deg_freedom) The right tail of Student's t-distribution
T.INV(probability, deg_freedom) The value at a probability of Student's t-distribution
T.INV.2T(probability, deg_freedom) The value at a probability of both its tails
T.TEST(array1, array2, tails, type) Whether two samples have the same mean
TREND(known_y's, [known_x's], [new_x's], [const]) Values on the line through known points
TRIMMEAN(array, percent) The average without the outermost values
VAR.P(number1, [number2], …) The variance of a population
VAR.S(number1, [number2], …) The variance, from a sample
VARA(value1, [value2], …) The same; text counts as 0 and TRUE as 1
VARPA(value1, [value2], …) The variance of a population; text counts as 0 and TRUE as 1
WEIBULL.DIST(x, alpha, beta, cumulative) The Weibull distribution
Z.TEST(array, x, [sigma]) How likely a mean above that of the sample is

# Database
DAVERAGE(database, field, criteria) The average of a column in the records that meet conditions
DCOUNT(database, field, criteria) How many of them have a number there
DCOUNTA(database, field, criteria) How many of them have something there
DGET(database, field, criteria) The value of the one record that meets conditions
DMAX(database, field, criteria) The largest number of a column in the records that meet conditions
DMIN(database, field, criteria) The smallest number of a column in the records that meet conditions
DPRODUCT(database, field, criteria) Multiplies a column in the records that meet conditions
DSTDEV(database, field, criteria) The standard deviation, with the records as a sample
DSTDEVP(database, field, criteria) The standard deviation, with the records as the population
DSUM(database, field, criteria) Adds a column in the records that meet conditions
DVAR(database, field, criteria) The variance, with the records as a sample
DVARP(database, field, criteria) The variance, with the records as the population

# Compatibility
BETADIST(x, alpha, beta, [A], [B]) The cumulative beta distribution
BETAINV(probability, alpha, beta, [A], [B]) The value at a probability of the beta distribution
BINOMDIST(number_s, trials, probability_s, cumulative) The chance of a number of successes
CHIDIST(x, deg_freedom) The right tail of the chi-squared distribution
CHIINV(probability, deg_freedom) The value at a probability of its right tail
CHITEST(actual_range, expected_range) Whether counts are as expected
CONFIDENCE(alpha, standard_dev, size) How far off an average may be, by the normal distribution
COVAR(array1, array2) The covariance of a population
CRITBINOM(trials, probability_s, alpha) The least number of successes at which a probability is reached
EXPONDIST(x, lambda, cumulative) The exponential distribution
FDIST(x, deg_freedom1, deg_freedom2) The right tail of the F-distribution
FINV(probability, deg_freedom1, deg_freedom2) The value at a probability of its right tail
FORECAST(x, known_y's, known_x's) The value at x on the line through known points
FTEST(array1, array2) Whether two samples vary as much as each other
GAMMADIST(x, alpha, beta, cumulative) The gamma distribution
GAMMAINV(probability, alpha, beta) The value at a probability of the gamma distribution
HYPGEOMDIST(sample_s, number_sample, population_s, number_pop) The chance of successes in a sample that is not put back
LOGINV(probability, mean, standard_dev) The value at a probability of the lognormal distribution
LOGNORMDIST(x, mean, standard_dev) The cumulative lognormal distribution
MODE(number1, [number2], …) The value that occurs most
NEGBINOMDIST(number_f, number_s, probability_s) The chance of failures before a number of successes
NORMDIST(x, mean, standard_dev, cumulative) The normal distribution
NORMINV(probability, mean, standard_dev) The value at a probability of the normal distribution
NORMSDIST(z) The cumulative standard normal distribution
NORMSINV(probability) The value at a probability of the standard normal distribution
PERCENTILE(array, k) The value below which a share of the data lies
PERCENTRANK(array, x, [significance]) Which share of the data lies below a value
POISSON(x, mean, cumulative) The chance of a number of events
QUARTILE(array, quart) A quartile
RANK(number, ref, [order]) The place of a number among others
STDEV(number1, [number2], …) The standard deviation, from a sample
STDEVP(number1, [number2], …) The standard deviation of a population
TDIST(x, deg_freedom, tails) One or both tails of Student's t-distribution
TINV(probability, deg_freedom) The value at a probability of both its tails
TTEST(array1, array2, tails, type) Whether two samples have the same mean
VAR(number1, [number2], …) The variance, from a sample
VARP(number1, [number2], …) The variance of a population
WEIBULL(x, alpha, beta, cumulative) The Weibull distribution
ZTEST(array, x, [sigma]) How likely a mean above that of the sample is

# LibreOffice
B(trials, probability, from, [to]) The chance of a number of successes, or of a range of them
CHISQDIST(x, deg_freedom, [cumulative]) The chi-squared distribution
CHISQINV(probability, deg_freedom) The value at a probability of the chi-squared distribution
FORECAST.ETS.ADD(target, values, timeline, [season], [completion], [aggregation]) What a series comes to, with seasons that add
FORECAST.ETS.MULT(target, values, timeline, [season], [completion], [aggregation]) What a series comes to, with seasons that multiply
FORECAST.ETS.PI.ADD(target, values, timeline, [confidence], [season], [completion], [aggregation]) How far off a forecast with seasons that add may be
FORECAST.ETS.PI.MULT(target, values, timeline, [confidence], [season], [completion], [aggregation]) How far off a forecast with seasons that multiply may be
FORECAST.ETS.STAT.ADD(values, timeline, type, [season], [completion], [aggregation]) How well a series with seasons that add can be forecast
FORECAST.ETS.STAT.MULT(values, timeline, type, [season], [completion], [aggregation]) How well a series with seasons that multiply can be forecast
FOURIER(array, grouped_by_columns, [inverse], [polar], [minimum]) The discrete Fourier transform
LEGACY.CHIDIST(x, deg_freedom) The right tail of the chi-squared distribution
LEGACY.CHIINV(probability, deg_freedom) The value at a probability of its right tail
LEGACY.FDIST(x, deg_freedom1, deg_freedom2) The right tail of the F-distribution
LEGACY.FINV(probability, deg_freedom1, deg_freedom2) The value at a probability of its right tail
LEGACY.NORMSDIST(z) The cumulative standard normal distribution
LEGACY.NORMSINV(probability) The value at a probability of the standard normal distribution
LEGACY.TDIST(x, deg_freedom, tails) One or both tails of Student's t-distribution
SKEWP(number1, [number2], …) How lopsided the distribution of a population is
`;
