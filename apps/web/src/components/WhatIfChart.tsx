import { series } from '../design/tokens';
import { compareSeries, crossingMonth } from '../lib/whatif';
import { Legend } from './Donut';
import { Chart } from './primitives/Chart';

/** Current plan against a what-if, balance over time. Redraws as the inputs change. */
export function WhatIfChart({
  label,
  period,
  current,
  scenario,
  scenarioName = 'What if',
  equityLine,
}: {
  label: string;
  period: string;
  current: number[];
  scenario: number[];
  scenarioName?: string;
  /** Balance at which equity hits 20% (80% of today's home value). Omit to hide the line. */
  equityLine?: number | undefined;
}) {
  if (current.length < 3 && scenario.length < 3) return null;
  const s = compareSeries(current, scenario, period);
  const showLine =
    equityLine !== undefined &&
    equityLine > 0 &&
    current[0] !== undefined &&
    current[0] > equityLine;
  const when = (b: number[]) => crossingMonth(b, equityLine ?? 0, period) ?? 'not in this plan';
  return (
    <div className="py-3">
      <Chart
        kind="lines"
        label={label}
        slots={s.slots}
        scrubLabels={s.labels}
        xLabels={s.xLabels}
        lines={[
          { label: 'Current plan', values: s.current, color: series[3] },
          { label: scenarioName, values: s.scenario, color: series[1] },
          ...(showLine
            ? [
                {
                  label: '20% equity',
                  values: s.current.map(() => equityLine as number),
                  color: series[0],
                  dashed: true,
                },
              ]
            : []),
        ]}
      />
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 type-caption text-ink-muted">
        <Legend color={series[3]} label="Current plan" />
        <Legend color={series[1]} label={scenarioName} />
        {showLine && <Legend color={series[0]} label="20% equity" />}
      </ul>
      {showLine && (
        <p className="mt-2 type-caption text-ink-muted">
          20% equity, at today's home value: current plan {when(current)}, {scenarioName}{' '}
          {when(scenario)}.
        </p>
      )}
    </div>
  );
}
