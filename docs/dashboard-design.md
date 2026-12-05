# Dashboard: use cases and time ranges

## Jobs to support

- **Compare services now.** See how remaining usage changes across providers
  with comparable windows. A percentage is relative to each provider's own
  allowance; it is not an absolute measure of tokens or credits.
- **Understand recent movement.** Inspect the last few cycles at a scale that
  makes changes visible. A 5-hour window and a weekly window need different
  time axes, even when both are displayed together on the dashboard.
- **Plan around the next reset.** Inspect an individual provider's reset and
  conditional pace estimate, without presenting an estimate as an observation.
- **Use expiring balances first.** See reported expiry dates and the amounts
  affected across providers without opening a detail panel. Individual grants
  appear in date order; unknown expiry and stale observations stay explicit.
- **Diagnose missing or stale collection.** See failed or stale providers and
  their last successful observation without presenting old values as current.

The page keeps comparisons, provider histories, current limits, balances, and
collection controls visible. Expiries are listed once in chronological order
at the top, while individual balance rows show all reported portions. Short
chart keys identify observed values and conditional estimates.

## Time-range decisions

The comparison charts show three times the stored window duration as history:
5-hour windows use the last 15 hours; 7-day windows use the last 21 days.
The range is local to each chart rather than one global elapsed-time filter.
Only percentage series with the same duration and calendar semantics are
overlaid. A monthly window is not combined with an exact 30-day window.

The provider-specific chart is for reset planning. When a current future reset
is known, it displays two durations of history and one duration ahead (15 hours
total for a 5-hour window). If a future reset or duration is unavailable, it
shows the whole selected horizon as history. Charts label the actual past and
future spans. Estimated pace lines are not observed values.

Window durations are stored metadata; some are derived from labels rather
than reported explicitly by providers. In particular, the current registry
represents a calendar month as 30 days, so its three-duration view is an
approximate 90 days, not exactly three calendar months. A missing duration is
not inferred by the dashboard: that series gets a separately labelled 21-day
fallback and is not overlaid with other unknown-duration series.

## Data and failure behavior

Each provider is queried separately for each required horizon, with server
downsampling applied to that horizon. In particular, a 15-hour plot is not
derived by zooming into a 21-day downsample. If one request fails, other
available plots remain visible and the partial failure is reported. When the
latest capture failed and no current windows exist, recent history is used to
discover window durations before fetching their specific horizons.

History responses contain observed points, not explicit gaps. Lines connect
those points and may span missing observations; they do not prove that data
was collected continuously. Collector failures and the last successful time
remain visible. Absolute credits and quota percentages are not overlaid.

The prior global elapsed-time selector was removed because one duration could
not describe both short and long windows. Balance history has no equivalent
quota cycle and retains its separately labelled 21-day history and outlook.
