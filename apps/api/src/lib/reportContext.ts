import {
  gasRegionOf,
  monthGasCents,
  monthWeather,
  priceToCents,
  type GasPoint,
  type ReportGas,
  type ReportWeather,
  type WeatherDay,
} from '@rise/shared/report';
import {
  CENSUS_VARS,
  CE_HOUSEHOLD_GROUPS,
  CE_QUINTILES,
  FRED_SERIES,
  blsRegionOf,
  ceSeriesId,
  latestAnnual,
  monthlyCentsOf,
  nearestQuintile,
  type CeItem,
  type OutsidePeerGroup,
  type PeerGroupDef,
  type ReportSource,
  homePriceSeries,
  parseBls,
  parseCensus,
  parseFred,
  priceOf,
  rateOf,
  type OutsideArea,
  type ReportOutside,
} from '@rise/shared/report';
import { addPeriods, periodEnd, periodStart } from '@rise/shared/budget';

/**
 * Outside context for the monthly report (SPEC §12.6): weather for the owner's ZIP and the
 * regional gas price. Both are optional and best-effort: any failure returns null and the
 * report simply has no such section. The ZIP goes to zippopotam.us and its coordinates to
 * Open-Meteo; no budget data goes anywhere.
 */

/** A ZIP's coordinates and state, looked up once when the ZIP is saved (see routes/me.ts). */
export interface Place {
  zip: string;
  lat: string;
  lon: string;
  state: string;
}

/** Outside calls give up after this long: a slow source must not hold the report up. */
const OUTSIDE_TIMEOUT_MS = 8_000;

/**
 * An outside GET with a deadline, cached at the edge for `ttl` seconds on success only: an error
 * answer (a 404 for a year not yet published, a 5xx) is never cached, so it cannot outlive the
 * outage that caused it.
 */
function outsideGet(fetcher: typeof fetch, url: string, ttl: number): Promise<Response> {
  return fetcher(url, {
    signal: AbortSignal.timeout(OUTSIDE_TIMEOUT_MS),
    cf: { cacheTtlByStatus: { '200-299': ttl, '400-599': 0 }, cacheEverything: true },
  });
}

export async function lookupZip(zip: string, fetcher: typeof fetch): Promise<Place | null> {
  try {
    const res = await outsideGet(fetcher, `https://api.zippopotam.us/us/${zip}`, 86_400 * 30);
    if (!res.ok) return null;
    const body = (await res.json()) as {
      places?: { latitude?: string; longitude?: string; 'state abbreviation'?: string }[];
    };
    const p = body.places?.[0];
    if (!p?.latitude || !p.longitude || !p['state abbreviation']) return null;
    return { zip, lat: p.latitude, lon: p.longitude, state: p['state abbreviation'] };
  } catch {
    return null;
  }
}

/** Open-Meteo's archive answer as daily readings; rows with a missing value are skipped. */
export function parseOpenMeteo(json: unknown): WeatherDay[] {
  const d = (json as { daily?: Record<string, unknown> } | null)?.daily;
  const time = d?.['time'];
  const hi = d?.['temperature_2m_max'];
  const lo = d?.['temperature_2m_min'];
  if (!Array.isArray(time) || !Array.isArray(hi) || !Array.isArray(lo)) return [];
  const out: WeatherDay[] = [];
  time.forEach((date: unknown, i: number) => {
    const h: unknown = hi[i];
    const l: unknown = lo[i];
    if (typeof date === 'string' && typeof h === 'number' && typeof l === 'number')
      out.push({ date, highF: h, lowF: l });
  });
  return out;
}

export async function fetchWeather(
  place: Place,
  month: string,
  today: string,
  fetcher: typeof fetch,
): Promise<ReportWeather | null> {
  try {
    const prev = addPeriods(month, -1);
    const lastYear = addPeriods(month, -12);
    const end = periodEnd(month) < today ? periodEnd(month) : today;
    const q = new URLSearchParams({
      latitude: place.lat,
      longitude: place.lon,
      start_date: periodStart(lastYear),
      end_date: end,
      daily: 'temperature_2m_max,temperature_2m_min',
      temperature_unit: 'fahrenheit',
      timezone: 'auto',
    });
    const res = await outsideGet(
      fetcher,
      `https://archive-api.open-meteo.com/v1/archive?${q}`,
      3600,
    );
    if (!res.ok) return null;
    const days = parseOpenMeteo(await res.json());
    const cur = monthWeather(days, month);
    if (!cur) return null;
    return { month: cur, prev: monthWeather(days, prev), lastYear: monthWeather(days, lastYear) };
  } catch {
    return null;
  }
}

/** EIA v2 weekly retail price rows as points in cents per gallon. */
export function parseEia(json: unknown): GasPoint[] {
  const rows = (json as { response?: { data?: unknown } } | null)?.response?.data;
  if (!Array.isArray(rows)) return [];
  const out: GasPoint[] = [];
  for (const r of rows as { period?: unknown; value?: unknown }[]) {
    const cents = priceToCents(String(r.value ?? ''));
    if (typeof r.period === 'string' && cents !== null) out.push({ date: r.period, cents });
  }
  return out;
}

export async function fetchGas(
  state: string,
  month: string,
  today: string,
  apiKey: string,
  fetcher: typeof fetch,
): Promise<ReportGas | null> {
  const region = gasRegionOf(state);
  if (!region) return null;
  try {
    const prev = addPeriods(month, -1);
    const lastYear = addPeriods(month, -12);
    const end = periodEnd(month) < today ? periodEnd(month) : today;
    const q = new URLSearchParams({
      api_key: apiKey,
      frequency: 'weekly',
      'data[0]': 'value',
      'facets[product][]': 'EPMR',
      'facets[duoarea][]': region.code,
      start: periodStart(lastYear),
      end,
      'sort[0][column]': 'period',
      'sort[0][direction]': 'asc',
      length: '120',
    });
    const res = await outsideGet(
      fetcher,
      `https://api.eia.gov/v2/petroleum/pri/gnd/data/?${q}`,
      3600,
    );
    if (!res.ok) return null;
    const pts = parseEia(await res.json());
    const monthCents = monthGasCents(pts, month);
    if (monthCents === null) return null;
    return {
      region: region.label,
      monthCents,
      prevCents: monthGasCents(pts, prev),
      lastYearCents: monthGasCents(pts, lastYear),
    };
  } catch {
    return null;
  }
}

/** One FRED series, oldest first, or null on any failure. Only the series id and the key leave. */
async function fredSeries(
  id: string,
  from: string,
  to: string,
  apiKey: string,
  fetcher: typeof fetch,
) {
  try {
    const q = new URLSearchParams({
      series_id: id,
      api_key: apiKey,
      file_type: 'json',
      observation_start: from,
      observation_end: to,
    });
    const res = await outsideGet(
      fetcher,
      `https://api.stlouisfed.org/fred/series/observations?${q}`,
      86_400,
    );
    if (!res.ok) return null;
    return parseFred(await res.json());
  } catch {
    return null;
  }
}

/**
 * BLS API v2 (registered key): several series in one POST, so regional prices cost one call.
 * Only series ids, years and the key leave. Null on any failure; FRED then covers the national ones.
 */
export async function fetchBls(
  ids: readonly string[],
  month: string,
  apiKey: string,
  fetcher: typeof fetch,
) {
  try {
    const res = await fetcher('https://api.bls.gov/publicAPI/v2/timeseries/data/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        seriesid: ids,
        startyear: String(Number(month.slice(0, 4)) - 2),
        endyear: month.slice(0, 4),
        registrationkey: apiKey,
      }),
      signal: AbortSignal.timeout(OUTSIDE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: unknown };
    if (body.status !== 'REQUEST_SUCCEEDED') return null;
    return parseBls(body);
  } catch {
    return null;
  }
}

/**
 * National figures from FRED, read as of the report month's end (a past month never sees later
 * data). Each series fails on its own: whatever answered is kept.
 */
export async function fetchFred(
  state: string | null,
  month: string,
  today: string,
  apiKey: string,
  fetcher: typeof fetch,
  blsKey?: string,
): Promise<Omit<ReportOutside, 'area' | 'peers'> & { blsOk: boolean | null }> {
  const end = periodEnd(month) < today ? periodEnd(month) : today;
  // Two and a half years back is enough for a year-ago reading from the latest one.
  const from = periodStart(addPeriods(month, -30));
  const get = (id: string) => fredSeries(id, from, end, apiKey, fetcher);
  const hpi = state ? homePriceSeries(state) : null;
  const region = state ? blsRegionOf(state) : null;
  const national = FRED_SERIES.prices;
  const bls = blsKey
    ? await fetchBls(
        [...national.map((p) => p.id), ...(region?.series ?? []).map((s) => s.id)],
        month,
        blsKey,
        fetcher,
      )
    : null;
  const [saving, mortgage, home, ...prices] = await Promise.all([
    get(FRED_SERIES.savingsRate),
    get(FRED_SERIES.mortgage30),
    hpi ? get(hpi) : null,
    // BLS first; any national series it did not return comes from FRED.
    ...national.map((p) => {
      const b = bls?.get(p.id);
      return b && b.length > 0 ? b : get(p.fredId);
    }),
  ]);
  return {
    blsOk: blsKey ? Boolean(bls && bls.size > 0) : null,
    // Monthly series trail by a month or more; the weekly mortgage rate by days.
    savingsRate: saving ? rateOf(saving, end, 20) : null,
    mortgage30: mortgage ? rateOf(mortgage, end, 10) : null,
    // Quarterly: a year-ago reading sits within a few weeks of the date a year earlier.
    homePrices:
      home && state ? priceOf(`Home prices in ${state.toUpperCase()}`, home, end, 20) : null,
    regionalPrices: (region?.series ?? []).flatMap((x) => {
      const pts = bls?.get(x.id);
      const r = pts ? priceOf(x.label, pts, end, 20) : null;
      return r ? [r] : [];
    }),
    prices: national.flatMap((p, i) => {
      const pts = prices[i];
      const r = pts ? priceOf(p.label, pts, end, 20) : null;
      return r ? [r] : [];
    }),
  };
}

/**
 * The Census's ACS 5-year estimates for the owner's ZIP area. The latest release is the survey
 * year two years back, and a year not yet published answers 404, so step back until one does.
 * Annual data: cached for a year.
 */
export async function fetchCensus(
  zip: string,
  today: string,
  apiKey: string,
  fetcher: typeof fetch,
): Promise<OutsideArea | null> {
  const thisYear = Number(today.slice(0, 4));
  for (const year of [thisYear - 1, thisYear - 2, thisYear - 3]) {
    try {
      const q = new URLSearchParams({
        get: CENSUS_VARS.join(','),
        for: `zip code tabulation area:${zip}`,
        key: apiKey,
      });
      const res = await outsideGet(
        fetcher,
        `https://api.census.gov/data/${year}/acs/acs5?${q}`,
        86_400 * 365,
      );
      if (!res.ok) continue;
      const area = parseCensus(await res.json(), year);
      if (area) return area;
    } catch {
      return null;
    }
  }
  return null;
}

/** One CE series' latest annual mean, or null; every failure is soft. */
async function ceLatest(
  code: string,
  item: CeItem,
  today: string,
  key: string,
  fetcher: typeof fetch,
) {
  const pts = await fredSeries(
    ceSeriesId(item, code),
    `${Number(today.slice(0, 4)) - 4}-01-01`,
    today,
    key,
    fetcher,
  );
  return pts ? latestAnnual(pts) : null;
}

/**
 * Peer spending from the Consumer Expenditure Survey (through FRED, with the FRED key): the
 * household types that fit with or without children, plus the income band whose average total
 * spending is closest to the household's own. About twenty small calls, once a month; any that
 * fail leave their group or figure out. Nothing about the household leaves but series ids.
 */
export async function fetchPeers(
  hasChildren: boolean,
  annualSpendCents: number,
  today: string,
  key: string,
  fetcher: typeof fetch,
): Promise<OutsidePeerGroup[]> {
  // Step one: each income band's total, to find the nearest band to this household's spending.
  const totals = await Promise.all(
    CE_QUINTILES.map(
      async (q) => [q.code, await ceLatest(q.code, 'total', today, key, fetcher)] as const,
    ),
  );
  const totalByCode = new Map(
    totals.flatMap(([code, v]) => (v ? [[code, v.dollars] as [string, number]] : [])),
  );
  const band = nearestQuintile(totalByCode, annualSpendCents);
  const groups: PeerGroupDef[] = [
    ...(hasChildren ? CE_HOUSEHOLD_GROUPS.withKids : CE_HOUSEHOLD_GROUPS.withoutKids),
    ...(band ? [band] : []),
  ];
  const rest = ['housing', 'groceries', 'diningOut', 'transportation'] as const;
  const rows = await Promise.all(
    groups.map(async (g) => {
      const items = await Promise.all(
        [['total', 'total'] as const, ...rest.map((r) => [r, r] as const)].map(
          async ([k, item]) => {
            // The band's total is already in hand.
            if (item === 'total' && g.kind === 'income') {
              const t = totalByCode.get(g.code);
              return [k, t === undefined ? null : { dollars: t, year: 0 }] as const;
            }
            return [k, await ceLatest(g.code, item, today, key, fetcher)] as const;
          },
        ),
      );
      const v = Object.fromEntries(items) as Record<
        'total' | (typeof rest)[number],
        { dollars: number; year: number } | null
      >;
      const m = (x: { dollars: number } | null) => (x ? monthlyCentsOf(x.dollars) : null);
      const year = Math.max(...items.map(([, x]) => x?.year ?? 0));
      const out: OutsidePeerGroup = {
        name: g.name,
        kind: g.kind,
        year: year || Number(today.slice(0, 4)) - 2,
        totalCents: m(v.total),
        housingCents: m(v.housing),
        groceriesCents: m(v.groceries),
        diningOutCents: m(v.diningOut),
        transportationCents: m(v.transportation),
      };
      return out;
    }),
  );
  // A group with no figures at all tells the model nothing.
  return rows.filter((r) => r.totalCents !== null || r.housingCents !== null);
}

export interface ContextOptions {
  /** Five digits, or empty for none. */
  zip: string;
  /** The ZIP's coordinates, looked up when it was saved; looked up here only when missing. */
  place?: Place | null | undefined;
  /** EIA key for gas prices; without it the gas section is left out. */
  eiaKey?: string | undefined;
  /** FRED key for national rates and prices; without it that context is left out. */
  fredKey?: string | undefined;
  /** BLS key (API v2) for category and regional prices; FRED covers national ones without it. */
  blsKey?: string | undefined;
  /** Census key for the ZIP area's income and household makeup. */
  censusKey?: string | undefined;
  /** Facts the owner confirmed in earlier months. */
  lifeNotes: readonly string[];
}

const hasOutside = (o: ReportOutside): boolean =>
  Boolean(
    o.savingsRate ||
    o.mortgage30 ||
    o.prices.length ||
    o.regionalPrices.length ||
    o.homePrices ||
    o.area,
  );

export async function fetchContext(
  o: ContextOptions,
  month: string,
  today: string,
  fetcher: typeof fetch,
): Promise<{
  weather: ReportWeather | null;
  gas: ReportGas | null;
  outside: ReportOutside | null;
  sources: ReportSource[];
}> {
  const zip = /^\d{5}$/.test(o.zip) ? o.zip : '';
  // The ZIP is looked up once, when it is saved; a stored place for another ZIP is stale.
  const saved = o.place && o.place.zip === zip ? o.place : null;
  const place = zip ? (saved ?? (await lookupZip(zip, fetcher))) : null;
  const [weather, gas, fred, area] = await Promise.all([
    place ? fetchWeather(place, month, today, fetcher) : null,
    place && o.eiaKey ? fetchGas(place.state, month, today, o.eiaKey, fetcher) : null,
    o.fredKey ? fetchFred(place?.state ?? null, month, today, o.fredKey, fetcher, o.blsKey) : null,
    zip && o.censusKey ? fetchCensus(zip, today, o.censusKey, fetcher) : null,
  ]);
  const outside: ReportOutside = {
    savingsRate: fred?.savingsRate ?? null,
    mortgage30: fred?.mortgage30 ?? null,
    prices: fred?.prices ?? [],
    regionalPrices: fred?.regionalPrices ?? [],
    homePrices: fred?.homePrices ?? null,
    area,
    peers: [],
  };
  // Only sources that were tried are listed; one that was tried and gave nothing shows as missing.
  const src = (name: string, tried: boolean, ok: boolean, asOf: string | null = null) =>
    tried ? [{ name, ok, asOf: ok ? asOf : null }] : [];
  const fredAsOf = fred?.savingsRate?.asOf ?? fred?.mortgage30?.asOf ?? null;
  const sources: ReportSource[] = [
    ...src('ZIP lookup', Boolean(zip) && !saved, Boolean(place)),
    ...src(
      'Weather (Open-Meteo)',
      Boolean(place),
      Boolean(weather),
      weather ? periodEnd(month) : null,
    ),
    ...src('Gas prices (EIA)', Boolean(place && o.eiaKey), Boolean(gas)),
    ...src(
      'National rates and prices (FRED)',
      Boolean(o.fredKey),
      Boolean(fred?.savingsRate || fred?.mortgage30 || fred?.prices.length),
      fredAsOf,
    ),
    ...src(
      'Regional prices (BLS)',
      fred?.blsOk !== null && fred?.blsOk !== undefined,
      fred?.blsOk === true,
      fred?.regionalPrices[0]?.asOf ?? null,
    ),
    ...src('Area figures (Census)', Boolean(zip && o.censusKey), Boolean(area)),
  ];
  return { weather, gas, outside: hasOutside(outside) ? outside : null, sources };
}
