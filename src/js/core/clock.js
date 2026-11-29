import { todayIso } from './dates.js';

/** The single place the app asks for "today", so tests can fix the date. */
let fixedToday = null;

export const today = () => fixedToday ?? todayIso();
export const nowMs = () => Date.now();

/** Test hook: pass an ISO date to freeze today, or null to use the real date again. */
export function setToday(iso) {
  fixedToday = iso;
}
