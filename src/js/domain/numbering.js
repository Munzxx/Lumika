const NUMBER_PATTERN = /^(\d{4})-(\d+)$/;

/** Next invoice number for a year in the form 2026-0007, one higher than the highest used. */
export function nextNumber(entries, year) {
  let highest = 0;
  for (const entry of entries) {
    if (entry.type !== 'inc' || !entry.number) continue;
    const match = NUMBER_PATTERN.exec(entry.number);
    if (match && Number(match[1]) === year) highest = Math.max(highest, Number(match[2]));
  }
  return `${year}-${String(highest + 1).padStart(4, '0')}`;
}
