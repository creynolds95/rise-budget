# Automatic home value

Once a month the Worker can look up the home's value (RentCast property valuation, free plan:
50 requests a month) and write it to the home value account on the Debt/Mortgage page.

## Setup

1. Add the key as a Worker secret named `RENTCAST_API_KEY` (dashboard: Worker → Settings →
   Variables and Secrets, or `npx wrangler secret put RENTCAST_API_KEY`). Never commit it.
2. Mortgage page → Manage → choose the manual home value account.
3. Settings → Home value: enter the property address (stored in the owner's settings, never in
   the repo), turn on "Update monthly".

## Behaviour

- The nightly housekeeping run asks once per month; if it fails it retries on later nights.
  Scheduled and "Refresh now" requests share a cap of 4 per UTC month.
- A failure (no key, error reply, no usable value) keeps the last value and is recorded in
  Settings → Home value and the activity log. Nothing is shown as an error screen.
- A value more than 25% away from the current one is held until the owner taps Use it / Keep mine.
- Turning "Update monthly" off keeps the value by hand; editing the balance by hand always works.
- No migration: state lives in `user.settings_json` (`homeValue`). Writes reuse `putSnapshotStmts`,
  `updateSettingsStmt` and `insertActivityStmt`; no new queries.
