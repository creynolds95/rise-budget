import { isBriefNarrative, type MonthlyReport } from '@rise/shared/report';
import { BriefNewsletter } from './BriefNewsletter';
import { MonthlyReportBody, type ReportControls, type ReportVoting } from './MonthlyReportBody';

/**
 * The Monthly Brief: the newsletter when the report was written in that shape, the card layout
 * for older stored reports and for figures alone (no key, or a failed call).
 */
export function MonthlyBrief({
  report,
  controls,
  voting,
}: {
  report: MonthlyReport;
  controls?: ReportControls | undefined;
  voting?: ReportVoting | undefined;
}) {
  return isBriefNarrative(report.narrative) ? (
    <BriefNewsletter
      report={report}
      narrative={report.narrative}
      controls={controls}
      voting={voting}
    />
  ) : (
    <MonthlyReportBody report={report} controls={controls} voting={voting} />
  );
}
