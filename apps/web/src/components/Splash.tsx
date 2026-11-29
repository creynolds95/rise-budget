import { useEffect, useMemo, useState } from 'react';
import { SPLASH_DEFAULT_NAME, drawAndSave, splashPool } from '../lib/splash';
import { BRAND_EST, BRAND_INITIAL, BRAND_NAME } from '../lib/brand';
import { useMe } from '../lib/queries';

/** The built-in name keeps the configured initial; a name typed in Settings uses its own first letter. */
const initialFor = (name: string): string =>
  BRAND_INITIAL && name === BRAND_NAME ? BRAND_INITIAL : name.charAt(0).toUpperCase();

/** One showing per page load: a lock/unlock or a route change never brings it back. */
let handled = false;

/** The crest: a shield, the first letter of the name, and a line for the reserve level. */
export function Crest({ initial, className = '' }: { initial: string; className?: string }) {
  return (
    <svg viewBox="-5.65 -5.65 111.3 111.3" className={className} role="img" aria-label="Crest">
      <path
        d="M50 8L83 19V50C83 71 69 83 50 92C31 83 17 71 17 50V19Z"
        fill="none"
        stroke="var(--color-gold)"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <text
        x="50"
        y="59"
        textAnchor="middle"
        fontSize="42"
        fontWeight="600"
        fill="var(--color-banner-ink)"
        style={{ fontFamily: 'var(--font-serif)' }}
      >
        {initial}
      </text>
      <rect x="33" y="67" width="34" height="3" rx="1.5" fill="var(--color-gold)" />
    </svg>
  );
}

/**
 * The welcome screen: crest, the name, a verse or quote, and a button to go in. On unless the
 * owner turns it off in Settings. The app loads behind it, so Continue is instant.
 */
export function Splash() {
  const settings = useMe().data?.settings.splash;
  const [open, setOpen] = useState(false);
  const pool = useMemo(() => (settings ? splashPool(settings) : []), [settings]);
  const [line, setLine] = useState<ReturnType<typeof drawAndSave>>(null);

  useEffect(() => {
    if (handled || !settings) return;
    handled = true;
    if (!settings.enabled) return;
    setLine(drawAndSave(pool));
    setOpen(true);
  }, [settings, pool]);

  if (!open || !line || !settings) return null;
  const name = settings.name.trim() || SPLASH_DEFAULT_NAME;
  const est = settings.est.trim() || BRAND_EST;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      // The same box and group as the boot screen in index.html, so handing off from it does not jump.
      style={{ paddingBottom: 'calc(var(--splash-lift, 0px) * 2)' }}
      className="fixed inset-0 z-[60] grid grid-rows-[1fr_auto_1fr] overflow-y-auto bg-banner px-8 text-banner-ink"
    >
      <div />
      <div className="flex flex-col items-center gap-6">
        <Crest initial={initialFor(name)} className="size-[200px]" />
        <p className="pl-[0.26em] text-center font-serif text-[20px] leading-[1.1] font-medium tracking-[0.26em] uppercase">
          {name}
        </p>
        <span className="-mt-1 h-px w-16 bg-gold" />
        {est && (
          <p className="-mt-1 pl-[0.32em] text-center font-serif text-xs leading-none tracking-[0.32em] text-banner-gold uppercase">
            Est. {est}
          </p>
        )}
      </div>
      <div className="flex flex-col items-center justify-between gap-8 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <figure className="flex max-w-md flex-col items-center gap-4 text-center">
          <blockquote className="font-serif text-2xl leading-snug italic">{line.text}</blockquote>
          <figcaption className="type-caption tracking-wide text-banner-ink/75">
            {line.cite}
          </figcaption>
        </figure>
        <button
          type="button"
          autoFocus
          onClick={() => setOpen(false)}
          className="min-h-12 w-full max-w-xs rounded-button border border-gold px-6 type-body font-medium text-banner-ink active:bg-white/10"
        >
          Continue
        </button>
      </div>
    </div>
  );
}
