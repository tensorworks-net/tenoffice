// Calc's Holt-Winters predictions. The period, initial conditions and search for the gains
// differ from Excel's. See tdf#94635 and the same monthly observations in tdf#165777.
import type { CellError } from '../../model.ts';
import { DIV0, VALUE } from '../values.ts';
import type { Model } from './smoothing.ts';

// Compare the first differences a period apart. Only whole periods at the end contribute.
export function calcPeriod(values: readonly number[]): number {
  if (values.length < 3) return values.length;
  const n = values.length, changes = new Float64Array(n - 1);
  for (let i = 1; i < n; i++) changes[i - 1] = values[i]! - values[i - 1]!;
  let best = Infinity, period = 1;
  for (let p = 1; p <= Math.min(n / 2, 8760); p++) {
    const first = n % p, count = changes.length - p - first;
    let distance = 0;
    for (let i = first; i < first + count; i++) {
      distance += Math.abs(changes[i]! - changes[i + p]!);
      if (distance >= best * count) break;
    }
    if (distance < best * count) {
      period = p;
      best = distance / count;
      if (!best) break;
    }
  }
  return period;
}

// Search the unit interval at a resolution of 1/1024. A flat score chooses zero.
// Leave the winning trial active so an enclosing search can continue from its seasonal estimates.
function minimize(evaluate: (gain: number) => number): void {
  let low = 0, high = 1, left = evaluate(low), right = evaluate(high);
  let middle = 0.5, score = evaluate(middle);
  if (left === right && score === left) {
    evaluate(0);
    return;
  }
  for (let i = 0; i < 9; i++) {
    if (left < right) [high, right] = [middle, score];
    else [low, left] = [middle, score];
    middle = (low + high) / 2;
    score = evaluate(middle);
  }
  if (Math.min(left, right) < score) evaluate(left < right ? low : high);
}

// Seasonal differences can be much smaller than the observations from which they are derived.
function sumOf(count: number, value: (index: number) => number): number {
  let sum = 0, correction = 0;
  for (let i = 0; i < count; i++) {
    const term = value(i), next = sum + term;
    correction += Math.abs(sum) >= Math.abs(term) ? sum - next + term : term - next + sum;
    sum = next;
  }
  return sum + correction;
}

// SEASONALITY validates the same complete cycles as FORECAST and STAT.
export function checkedPeriod(values: readonly number[], period: number): number | CellError {
  if (period <= 1) return period;
  if (values.length < 2 * period) return VALUE;
  for (let start = 0; start + period <= values.length; start += period) {
    if (!sumOf(period, (i) => values[start + i]!)) return DIV0;
  }
  return period;
}

export function calcModel(values: readonly number[], period: number, multiply: boolean): Model | CellError {
  const n = values.length, seasonal = period > 1;
  let slope = (values[n - 1]! - values[0]!) / (n - 1), first = values[0]!;
  const effects = new Float64Array(seasonal ? n : 0);
  if (seasonal) {
    // Initial trend comes from the first two cycles. Estimate each phase
    // relative to the trend-adjusted mean of every complete cycle.
    const cycles = Math.floor(n / period);
    slope = sumOf(period, (j) => values[j + period]! - values[j]!) / (period * period);
    const means: number[] = [];
    for (let offset = 0; offset < cycles * period; offset += period) {
      const mean = sumOf(period, (j) => values[offset + j]!) / period;
      if (!mean) return DIV0;
      means.push(mean);
    }
    for (let j = 0; j < period; j++) {
      const adjustment = (j - (period - 1) / 2) * slope;
      effects[j] = sumOf(cycles, (i) => {
        const mean = means[i]! + adjustment, value = values[i * period + j]!;
        return multiply ? value / mean : value - mean;
      }) / cycles;
    }
    first /= effects[0]!;
  }

  let level = first, trend = slope, alpha = 0, beta = 0, gamma = 0;
  const errors = new Float64Array(n);
  const trial = (): number => {
    level = first;
    trend = slope;
    let total = 0;
    for (let i = 1; i < n; i++) {
      const y = values[i]!, previous = level, base = level + trend;
      let estimate = base;
      if (!seasonal) {
        level = alpha * y + (1 - alpha) * base;
      } else {
        // Calc updates the first cycle in place between trials. For the additive model
        // the first phase of the second cycle is updated in place as well.
        const phase = i >= period + (multiply ? 0 : 1) ? i - period : i;
        const effect = effects[phase]!;
        level = alpha * (multiply ? y / effect : y - effect) + (1 - alpha) * base;
        effects[i] = gamma * (multiply ? y / level : y - level) + (1 - gamma) * effect;
        estimate = multiply ? base * effects[phase]! : base + effects[phase]!;
      }
      trend = beta * (level - previous) + (1 - beta) * trend;
      const error = y - estimate;
      errors[i] = error;
      total += error * error;
    }
    return total / (n - 1);
  };
  const adjustTrend = (gain: number) => {
    beta = gain;
    return trial();
  };
  const adjustSeason = (gain: number) => {
    gamma = gain;
    minimize(adjustTrend);
    return trial();
  };
  minimize((gain) => {
    alpha = gain;
    minimize(seasonal ? adjustSeason : adjustTrend);
    return trial();
  });
  const seasons = new Array<number>(period).fill(0);
  // Start with the phase preceding the final observation for exact multiples of a cycle.
  if (seasonal) for (let i = n - 1 - period; i < n - 1; i++) seasons[i % period] = effects[i]!;
  return { level, trend, alpha, beta, gamma, seasons, errors };
}

// For double smoothing Calc scales the initial uncertainty by confidence and
// horizon. Divide by the first-step variance before taking the square root.
// Interpolate the two bracketing intervals without allocating intervening dates.
export function calcWidth(steps: number, step: number, confidence: number, initial: number): number {
  const rest = 1 - confidence, base = 1 + 3 * rest;
  const factor = confidence * confidence / (base + 2 * confidence * rest * rest);
  const width = (ahead: number) => initial * Math.sqrt(1 + ahead * factor * (base + ahead * confidence));
  const whole = Math.floor(steps), first = width(whole - 1);
  return whole === steps ? first : first + (steps - whole) * step * (width(whole) - first);
}
