import { useSearchParams } from 'react-router';

/**
 * `?from=Label|/path` names where a detail page's back control goes (DESIGN-SYSTEM §5: back
 * always names its origin). Only same-app paths are accepted; anything else falls back.
 */
/** The screen a pushed Transactions list (opened from a category or account) returns to. */
export function listOrigin(raw: string | null): { label: string; to: string } | null {
  const found = backFrom(raw, { label: '', to: '' });
  return found.to ? found : null;
}

export function backFrom(
  raw: string | null,
  fallback = { label: 'Transactions', to: '/transactions' },
): { label: string; to: string } {
  const text = raw ?? '';
  const cut = text.indexOf('|');
  // Split on the first bar only: the path may itself carry a nested `?from=` to chain back.
  const label = cut < 0 ? '' : text.slice(0, cut);
  const to = cut < 0 ? '' : text.slice(cut + 1);
  return label.trim() && to.startsWith('/') && !to.startsWith('//') ? { label, to } : fallback;
}

/**
 * The back control of a Financial health detail page: the Financial health menu, unless the
 * page was opened from the dashboard panel (`?from=Dashboard|/`), which it then returns to.
 */
export function useHealthBack(): { label: string; to: string } {
  const [params] = useSearchParams();
  return backFrom(params.get('from'), { label: 'Financial health', to: '/financial-health' });
}
