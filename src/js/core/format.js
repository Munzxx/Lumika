const NUMBER = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 2 });

export const formatNumber = (value) => NUMBER.format(value);
export const MONTHS_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** Rounds up to a tidy chart maximum such as 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceMax(value) {
  if (!(value > 0)) return 100;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= value) return step * power;
  }
  return 10 * power;
}
