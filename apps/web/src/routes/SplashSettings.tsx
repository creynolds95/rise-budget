import { SPLASH_DEFAULTS, SplashQuote, SplashScripture } from '@rise/shared/schemas';
import type { SplashSettings } from '@rise/shared/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../components/primitives/Button';
import { Group, GroupRow } from '../components/primitives/Group';
import { Toggle } from '../components/primitives/Toggle';
import { api } from '../lib/api';
import { useMe } from '../lib/queries';
import { BRAND_EST } from '../lib/brand';
import { SPLASH_DEFAULT_NAME } from '../lib/splash';
import { BUILT_IN_QUOTES, BUILT_IN_SCRIPTURE } from '../lib/splashQuotes';

function useSplash() {
  const me = useMe().data;
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (splash: SplashSettings) => api('PATCH', '/me/settings', { splash }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  return { splash: me?.settings.splash ?? SPLASH_DEFAULTS, ready: !!me, save };
}

const FIELD =
  'min-h-11 w-full rounded-button bg-canvas px-3 py-2 outline-none placeholder:text-ink-faint';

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
      footer="Shows once each time the app opens, after the lock. Tap Continue to go in."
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

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="danger" aria-label={label} onClick={onClick} className="shrink-0">
      Remove
    </Button>
  );
}

/** Verses of your own, mixed in with the built-in ESV set. */
export function ScriptureSection() {
  const { splash, ready, save } = useSplash();
  const [ref, setRef] = useState('');
  const [text, setText] = useState('');
  if (!ready) return null;
  const parsed = SplashScripture.safeParse({ ref, text });
  return (
    <>
      <Group
        title="Add a verse"
        footer="Quote only text you have the right to use, such as the ESV."
      >
        <div className="flex flex-col gap-2 p-3">
          <input
            aria-label="Reference"
            value={ref}
            maxLength={60}
            placeholder="Reference, e.g. Psalm 37:16"
            onChange={(e) => setRef(e.target.value)}
            className={FIELD}
          />
          <textarea
            aria-label="Verse text"
            value={text}
            maxLength={600}
            rows={3}
            placeholder="Verse text"
            onChange={(e) => setText(e.target.value)}
            className={FIELD}
          />
          <Button
            disabled={!parsed.success || save.isPending}
            onClick={() => {
              if (!parsed.success) return;
              save.mutate({ ...splash, scripture: [...splash.scripture, parsed.data] });
              setRef('');
              setText('');
            }}
          >
            Add verse
          </Button>
        </div>
      </Group>
      <Group
        title={`Yours (${splash.scripture.length})`}
        footer={`${BUILT_IN_SCRIPTURE.length} verses are built in.`}
      >
        {splash.scripture.length === 0 && <GroupRow label="None yet" />}
        {splash.scripture.map((v, i) => (
          <GroupRow key={`${v.ref}-${i}`} label={v.ref} hint={v.text}>
            <RemoveButton
              label={`Remove ${v.ref}`}
              onClick={() =>
                save.mutate({ ...splash, scripture: splash.scripture.filter((_, j) => j !== i) })
              }
            />
          </GroupRow>
        ))}
      </Group>
    </>
  );
}

/** Quotes of your own, mixed in with the built-in ones. */
export function QuotesSection() {
  const { splash, ready, save } = useSplash();
  const [text, setText] = useState('');
  const [author, setAuthor] = useState('');
  const [source, setSource] = useState('');
  if (!ready) return null;
  const parsed = SplashQuote.safeParse({ text, author, source });
  return (
    <>
      <Group
        title="Add a quote"
        footer="Check the wording against the book or sermon before you add it."
      >
        <div className="flex flex-col gap-2 p-3">
          <textarea
            aria-label="Quote"
            value={text}
            maxLength={600}
            rows={3}
            placeholder="Quote"
            onChange={(e) => setText(e.target.value)}
            className={FIELD}
          />
          <input
            aria-label="Author"
            value={author}
            maxLength={60}
            placeholder="Author"
            onChange={(e) => setAuthor(e.target.value)}
            className={FIELD}
          />
          <input
            aria-label="Book or sermon"
            value={source}
            maxLength={120}
            placeholder="Book or sermon (optional)"
            onChange={(e) => setSource(e.target.value)}
            className={FIELD}
          />
          <Button
            disabled={!parsed.success || save.isPending}
            onClick={() => {
              if (!parsed.success) return;
              save.mutate({ ...splash, quotes: [...splash.quotes, parsed.data] });
              setText('');
              setAuthor('');
              setSource('');
            }}
          >
            Add quote
          </Button>
        </div>
      </Group>
      <Group
        title={`Yours (${splash.quotes.length})`}
        footer={`${BUILT_IN_QUOTES.length} quotes are built in.`}
      >
        {splash.quotes.length === 0 && <GroupRow label="None yet" />}
        {splash.quotes.map((q, i) => (
          <GroupRow
            key={`${q.author}-${i}`}
            label={q.source ? `${q.author}, ${q.source}` : q.author}
            hint={q.text}
          >
            <RemoveButton
              label={`Remove quote by ${q.author}`}
              onClick={() =>
                save.mutate({ ...splash, quotes: splash.quotes.filter((_, j) => j !== i) })
              }
            />
          </GroupRow>
        ))}
      </Group>
    </>
  );
}
