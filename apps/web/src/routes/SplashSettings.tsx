import { SPLASH_DEFAULTS } from '@rise/shared/schemas';
import type { SplashSettings } from '@rise/shared/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Group, GroupRow } from '../components/primitives/Group';
import { Toggle } from '../components/primitives/Toggle';
import { api } from '../lib/api';
import { useMe } from '../lib/queries';
import { BRAND_EST } from '../lib/brand';
import { SPLASH_DEFAULT_NAME } from '../lib/splash';

function useSplash() {
  const me = useMe().data;
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (splash: SplashSettings) => api('PATCH', '/me/settings', { splash }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  return { splash: me?.settings.splash ?? SPLASH_DEFAULTS, ready: !!me, save };
}

/** Turn the welcome screen on and set the name it shows. */
export function SplashSection() {
  const { splash, ready, save } = useSplash();
  const [name, setName] = useState<string | null>(null);
  const [est, setEst] = useState<string | null>(null);
  if (!ready) return null;
  const shown = name ?? splash.name;
  const shownEst = est ?? splash.est;
  return (
    <Group
      title="Welcome screen"
      footer="Shows for a moment each time the app opens, after the lock. Tap to skip."
    >
      <GroupRow label="Show on open">
        <Toggle
          label="Show on open"
          on={splash.enabled}
          disabled={save.isPending}
          onChange={(enabled) => save.mutate({ ...splash, enabled })}
        />
      </GroupRow>
      <GroupRow label="Name" htmlFor="splash-name" hint={`Blank shows “${SPLASH_DEFAULT_NAME}”.`}>
        <input
          id="splash-name"
          value={shown}
          maxLength={40}
          placeholder={SPLASH_DEFAULT_NAME}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (name !== null && name.trim() !== splash.name) save.mutate({ ...splash, name });
            setName(null);
          }}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-right outline-none placeholder:text-ink-faint"
        />
      </GroupRow>
      <GroupRow label="Est." htmlFor="splash-est" hint="A year under the name. Blank shows none.">
        <input
          id="splash-est"
          value={shownEst}
          maxLength={12}
          inputMode="numeric"
          placeholder={BRAND_EST || 'None'}
          onChange={(e) => setEst(e.target.value)}
          onBlur={() => {
            if (est !== null && est.trim() !== splash.est) save.mutate({ ...splash, est });
            setEst(null);
          }}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-right outline-none placeholder:text-ink-faint"
        />
      </GroupRow>
    </Group>
  );
}
