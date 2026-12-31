import { Link, useNavigate, useSearchParams } from 'react-router';
import { BackLink } from '../components/BackLink';
import { Icon } from '../components/primitives/Icon';
import { addMonths, monthName } from '../lib/dates';
import { backFrom } from '../lib/nav';
import { PageBar } from '../lib/pageBar';
import { useToday } from '../lib/queries';
import { transitionClick } from '../lib/transition';
import { MonthlyReportView } from './MonthlyReport';

const short = (period: string) => monthName(period, false).slice(0, 3);

/**
 * The monthly report on its own page, apart from the charts under Reports: a written note on
 * a finished month. The gear opens the Settings tab that holds everything the report reads.
 */
export function MonthlyReportPage() {
  const today = useToday();
  const thisMonth = today.slice(0, 7);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const home = addMonths(thisMonth, -1);
  const month = params.get('m') ?? home;
  const back = backFrom(params.get('from'), { label: 'Dashboard', to: '/' });
  const settingsTo = `/settings/monthly?from=${encodeURIComponent('Monthly Brief|/monthly')}`;
  const go = (m: string) => {
    const next = new URLSearchParams(params);
    if (m === home) next.delete('m');
    else next.set('m', m);
    setParams(next, { replace: true });
  };
  return (
    <div className="mx-auto max-w-2xl wide:max-w-4xl pb-16">
      <PageBar>
        <BackLink to={back.to} label={back.label} />
        <h1 className="type-body font-semibold" data-bar-title>
          Monthly Brief
        </h1>
        <Link
          to={settingsTo}
          aria-label="Monthly Brief settings"
          onClick={transitionClick(navigate, settingsTo, 'forward')}
          className="-mr-2 flex size-11 items-center justify-center justify-self-end rounded-full active:bg-sage-100"
        >
          <Icon name="gear" size={22} />
        </Link>
      </PageBar>
      <nav aria-label="Month" className="gutter flex items-center justify-between pt-4">
        <button
          className="min-h-11 min-w-11 text-sage-700"
          onClick={() => go(addMonths(month, -1))}
        >
          ‹ {short(addMonths(month, -1))}
        </button>
        <h2 className="type-title">{monthName(month, month.slice(0, 4) !== today.slice(0, 4))}</h2>
        <button
          className="min-h-11 min-w-11 text-sage-700 disabled:opacity-0"
          disabled={month >= thisMonth}
          onClick={() => go(addMonths(month, 1))}
        >
          {short(addMonths(month, 1))} ›
        </button>
      </nav>
      <section className="gutter">
        <MonthlyReportView month={month} />
      </section>
    </div>
  );
}
