// Office draws no bubble whose size is not said, while here all are alike then. Files say 1 for each of them, as those of
// Excel do, and what is read does not have it.
import type { Series } from './model.ts';

export const withSizes = <T extends Pick<Series, 'values' | 'sizes'>>(series: T): T =>
  (series.sizes || !series.values?.values.length ? series : { ...series, sizes: { values: series.values.values.map(() => 1) } });

export function withoutSizes<T extends Pick<Series, 'sizes'>>(series: T): T {
  const { sizes, ...rest } = series;
  return sizes && sizes.formula === undefined && sizes.values.every((size) => size === 1) ? rest as T : series;
}
