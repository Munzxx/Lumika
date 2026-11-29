import { MONTHS_SHORT, niceMax } from '../../core/format.js';

/** Bar chart of turnover and costs per month, as inline SVG. Amounts are in cents. */
export function chartSvg(calc) {
  const W = 520;
  const H = 240;
  const L = 46;
  const R = 6;
  const T = 14;
  const B = 28;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const toEuros = (cents) => cents / 100;
  const max = niceMax(toEuros(Math.max(...calc.monthlyTurnover, ...calc.monthlyCosts)));

  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Omzet en kosten per maand in ${calc.year}">`;
  for (let i = 0; i <= 4; i++) {
    const tick = (max * i) / 4;
    const y = T + plotH - (tick / max) * plotH;
    const label = tick >= 1000 ? `${(tick / 1000).toLocaleString('nl-NL', { maximumFractionDigits: 1 })}k` : String(Math.round(tick));
    svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="ct" x="${L - 8}" y="${y + 4}" text-anchor="end">${label}</text>`;
  }
  const group = plotW / 12;
  const bar = Math.min(16, group * 0.34);
  for (let m = 0; m < 12; m++) {
    const x0 = L + group * m + group / 2;
    const hTurnover = (Math.max(0, toEuros(calc.monthlyTurnover[m])) / max) * plotH;
    const hCosts = (Math.max(0, toEuros(calc.monthlyCosts[m])) / max) * plotH;
    if (hTurnover > 0) svg += `<rect x="${x0 - bar - 1}" y="${T + plotH - Math.max(hTurnover, 1.5)}" width="${bar}" height="${Math.max(hTurnover, 1.5)}" rx="2" fill="var(--brand)"/>`;
    if (hCosts > 0) svg += `<rect x="${x0 + 1}" y="${T + plotH - Math.max(hCosts, 1.5)}" width="${bar}" height="${Math.max(hCosts, 1.5)}" rx="2" fill="var(--bar2)"/>`;
    svg += `<text class="ct" x="${x0}" y="${H - 8}" text-anchor="middle">${MONTHS_SHORT[m]}</text>`;
  }
  if (!calc.turnover && !calc.costs) {
    svg += `<text class="empty" x="${L + plotW / 2}" y="${T + plotH / 2}" text-anchor="middle">Nog geen cijfers voor ${calc.year}</text>`;
  }
  return `${svg}</svg>`;
}
