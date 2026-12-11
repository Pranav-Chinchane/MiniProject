import type { Method } from '../api/types';

/** Minutes from midnight -> "HH:MM", with "+1d" past midnight. */
export function hhmm(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const day = Math.floor(minutes / 1440);
  const rest = ((minutes % 1440) + 1440) % 1440;
  const text = `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
  return day > 0 ? `${text} +${day}d` : text;
}

/** "HH:MM" (from <input type="time">) -> minutes from midnight. */
export function toMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(minutes: number): string {
  return hhmm(minutes % 1440);
}

export const num = (n: number) => n.toLocaleString('en-US');

export const pct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export const METHOD_LABEL: Record<Method, string> = {
  BASELINE: 'Baseline (IP)',
  STANDARD_RBS: 'Standard RBS',
  WEIGHTED_RBS: 'Passenger-weighted RBS',
};

export const RULE_LABEL: Record<string, string> = {
  ONE_SLOT: 'One slot per flight',
  BEFORE_SCHEDULED: 'Slot before scheduled arrival',
  CAPACITY: 'Runway capacity exceeded',
  CLOSED_RUNWAY: 'Closed runway used',
  MAX_DELAY: 'Maximum delay exceeded',
  UNKNOWN_REF: 'Unknown flight or runway',
};
