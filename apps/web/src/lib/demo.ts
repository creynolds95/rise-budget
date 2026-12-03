/**
 * Demo mode: every dollar amount and percentage on screen is replaced with a fixed-width mask, so
 * the app can be shown to someone without revealing the owner's finances. Display only: nothing
 * stored, sent or computed changes. The choice lives on this device (localStorage).
 */
import { useSyncExternalStore } from 'react';

const KEY = 'reserve-demo';

/** Fixed width, so a screen's layout is the same with demo mode on or off. */
export const MASK = '•••';
export const MONEY_MASK = `$${MASK}`;
export const PCT_MASK = `${MASK}%`;

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let on = read();
const listeners = new Set<() => void>();

export const isDemo = () => on;

/** Sets (or clears) `data-demo` on the root element so CSS can mask editable fields. */
export function applyDemo(): void {
  if (typeof document === 'undefined') return;
  if (on) document.documentElement.setAttribute('data-demo', '');
  else document.documentElement.removeAttribute('data-demo');
}

/** Sets the mode, applies it to the page, and re-renders every subscriber. */
export function setDemo(next: boolean): void {
  on = next;
  try {
    if (next) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be unavailable (private mode); the choice just won't survive a reload.
  }
  applyDemo();
  listeners.forEach((l) => l());
}

export function useDemo(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => on,
  );
}

/** Free text (a written narrative) with every $ amount and percentage masked. */
export function maskText(text: string): string {
  if (!on) return text;
  return text
    .replace(/-?\$[\d,]+(?:\.\d+)?[KMkm]?/g, MONEY_MASK)
    .replace(/-?\d+(?:\.\d+)?%/g, PCT_MASK);
}
