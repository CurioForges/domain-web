# Native causal log cards (PR #5)

The current view consumes the kernel's real log output contract (#114 and #118).
The original expandable card interaction is retained, without a second tree panel.

- One `causal.group_id` is one group. The sole parent edge is `parent_group_id`.
  `period_id`, `parent_period_id`, `message_id` and `source_message_id` remain
  unmodified raw evidence; none is substituted for the group edge. A period
  can generate multiple groups when its authoritative parent changes.
- Ordinary history and SSE feed the same presentation. Structural receipt,
  submission and handler/period events do not appear as log content, nor
  do they create placeholder cards. Ungrouped ordinary logs stay visible.
- Expanding a group displays its real records and loaded child groups, newest
  first. Missing parents remain independent until normal paging imports them.
  There is no recursive relation query, per-card detail query, status inference,
  phase/text pairing, or log-specific engine-state polling. Native progress is
  independent. No duplicate causal projection is maintained.
- Historical and live copies of the same kernel event are deduplicated by
  event ID; different genuine outputs with identical text remain separate.
- The former relation HTTP selectors, standalone causal component, timeline
  projection, and lifecycle event view were removed. Actual record details
  still show the unmodified raw structured JSON.

## Verified on Windows x64

Kernel runtime from the dual master 77ef16ed1c8c467a9c125a31f7d83346f3c82301
(source runtime same as aa443ab; SHA256
335c82b728ba9228af6b09dacc2496856c170bee2f9aa5d3d91c1123d3df0089).

- npm test: 117 passed, zero failures; npm run build passed.
- Actual earlier kernel T01–T08 raw 146 records, 100 groups, 91 edges; T09
  raw 64 records, 52 groups, 51 edges. Projection matched every group edge
  and retained every actual event exactly once.
- New independent kernel instance with real A/B/C/D handlers and this Web
  domain at localhost:18001 generated 64 T09 logs / 52 groups. Mounted
  HTTP and Chromium tests plus real probe history/SSE integration passed
  3/3. Chromium expanded all 52 groups, saw all 64 raw records, 0 additional
  history requests on expansion, 0 page errors.
- First fixture launch lacked demo.py; copied the missing fixture dependency
  into a second independent directory and reran successfully. No kernel or
  production business domain code was modified.
- Old 8000 and RunnerMeld preview/production were not switched.

Native Debian source verification and final owner review are separate.
