# IP history and licence use — local handoff

Branch: `feat/ip-licence`. The implementation is read-only and tested with fake
upstreams. No dev server, live tenant query, push, merge, tag, release, or
`go/web` rebuild was performed.

## Remaining integration issue

The brief requires registering Licence use in the panel inventories while
deferring its UI component. The existing `panelHelp.test.js` test requires every
inventory entry to have help text, and another test requires that help text to
belong to a rendered component. Registering this future panel therefore fails
`every panel with help says how it is built, and nothing else does` with
`actual: ['licence-use'], expected: []`.

That test was not changed or bypassed. The five panel metadata/documentation
files are left as an uncommitted integration draft, so the local implementation
commit contains the passing backend and pure JS work. Complete those five files
together with the separately requested UI component after its mockup.

## Acceptance checks

All numbered checks below passed in the working copy. Check 11 belongs to the
uncommitted panel integration draft; the overall existing UI suite is not green.

| # | Brief check | Named passing test |
|---|---|---|
| 1 | CQID cube, filter and newest-first order | `TestIPHistoryCQIDQueryAndNewestFirst` |
| 2 | IPv6 shortened; invalid address refused with reason | `TestIPHistoryNormalizesIPv6AndRejectsNonAddress` |
| 3 | Error with reason differs from empty | `TestIPHistoryEmptyAndFailureDiffer` |
| 4 | At most 200 rows, cutoff flag, no total | `TestIPHistoryCutoffHasNoTotal` |
| 5 | One licence pool failing preserves other pools; no total | `TestLicenceUseFailedPoolKeepsOthersAndRetries` |
| 6 | Missing purchased amount gives tokens only | `TestLicenceUseBoundedV1QueriesLatestGroupsAndCache` |
| 7 | Both routes reject write methods; only cube reads upstream | `TestIPLicenceRoutesGETOnlyAndReadOnly` |
| 8 | History wording, durations and newest-first | `IP history formats still held, seen once, durations and newest first` |
| 9 | No percentage for missing/null/zero purchased | `licence model never emits a percent for missing or zero purchased tokens` |
| 10 | Every V1 query carries a bounded range | `TestLicenceUseBoundedV1QueriesLatestGroupsAndCache` |
| 11 | Panel metadata agrees in Go, JSON and docs | `TestPanelSourcesLicenceUse`, `TestPanelSources_MatchTheUIFile`, `TestPanelSources_MatchTheDocs`, `TestPanelSources_FactsHoldTogether` |
| 12 | Every route classified | `TestEveryRouteHasAGroup` |

Additional passing checks cover malformed history rows, stale/future/missing
sightings, empty/malformed licence responses, concurrent pool reads, failed-pool
retry, healthy-pool cache reuse, numeric `last_updated`, and the existing Overview
model tests. Focused Go race checks passed.

## Red before green

The first Go feature runs failed because `FetchIPHistory`, `CSPLicenceUse` and
`licenceUseTTL` did not exist. The first JS run failed with `ERR_MODULE_NOT_FOUND`
for the two new modules. The route test then failed with 404 responses before
registration; the new panel test failed with `licence-use missing` before the
metadata was added. Existing route/group tests were reused rather than made to
fail artificially.

Two additional behavior checks were seen failing and then passing:
`TestIPHistoryMalformedRowsAreErrors` initially accepted malformed rows, and
`TestLicenceUseAsOfPreservesNumericLastUpdated` initially returned null for a
numeric freshness measure. Both were fixed in the implementation.

The exact panel count in the draft was updated from 93 to 94 to account for the
one panel explicitly requested by the brief; no equality or coverage check was
removed. The existing UI coverage failure remains reported above.

## Actual test output

From `go/`, the full changed-package run returned:

```text
$ go test ./internal/dashboard/... ./internal/server/... -count=1
ok  	bloxsmith/internal/dashboard	122.743s
ok  	bloxsmith/internal/server	70.867s
```

After the final timestamp fixes, both complete packages were rerun:

```text
$ go test ./internal/dashboard/... -count=1
ok  	bloxsmith/internal/dashboard	122.408s

$ go test ./internal/server/... -count=1
ok  	bloxsmith/internal/server	71.633s

$ go test -race ./internal/dashboard/... -run 'Test(IPHistory|LicenceUse)' -count=1
ok  	bloxsmith/internal/dashboard	1.372s
```

From `ui/`, the new tests plus existing Overview and cube-name tests returned:

```text
$ node --test src/lib/ipHistory.test.js src/tabs/overview/licenceModel.test.js src/tabs/overview/model.test.js src/lib/cubeNames.test.js
ℹ tests 36
ℹ suites 0
ℹ pass 36
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 581.152417
```

The separately run existing panel help tests returned:

```text
$ node --test src/lib/panelHelp.test.js
ℹ tests 12
ℹ pass 11
ℹ fail 1
✖ every panel with help says how it is built, and nothing else does
AssertionError: in panel_sources.go but not in PANEL_HELP
actual: [ 'licence-use' ]
expected: []
```

The first broader JS run could not load React because this copy had no
`ui/node_modules`. Copying the existing installed dependencies into this copy
resolved that environment failure; no dependency manifests were changed.
`oxlint --deny-warnings` passed for the four new JS files with no output.

## API and model choices

`FetchIPHistory(ctx, cqid, ip)` accepts exactly one selector. Its response has
`availability`, `reason`, `rows`, `truncated`, and an explicit warning that past
holders may be missing. It requests 201 rows to prove the 200-row cutoff.

`CSPLicenceUse()` returns seven independent readings. Management objects is
labelled a breakdown of Management, never added to a grand total. Each successful
or empty pool is cached for an hour per tenant; failed pools are retried. The
bounded range is `last 7 days`, and each dimension group's latest timestamp wins.

The purchased amount is null and there are no percentage fields. `as_of` is
Management's raw `last_updated`, including numeric values without guessing their
epoch unit. Its source is named explicitly. Other pools' `as_of` stays null:
their freshness members were not confirmed by the brief, and a snapshot's
`timestamp` is not substituted for actual freshness.

`ipHistoryRows(rows, nowMs)` treats timezone-free cube dates as UTC. An equal
start/end is always “seen once”. “Still seen” requires a non-future discovery
within 24 hours; durations stop at the recorded observation, not the clock now.
`licenceModel(data)` preserves each pool's error and never computes percentages.

## Changed files

Implementation and tests for the local commit:

```text
PLAN.md
IPLICENCE-REPORT.md
go/internal/dashboard/cube_names.go
go/internal/dashboard/cube_query.go
go/internal/dashboard/iphistory.go
go/internal/dashboard/iphistory_test.go
go/internal/dashboard/licenceuse.go
go/internal/dashboard/licenceuse_test.go
go/internal/server/csp.go
go/internal/server/groups.go
go/internal/server/iplicence_test.go
ui/src/lib/ipHistory.js
ui/src/lib/ipHistory.test.js
ui/src/tabs/overview/licenceModel.js
ui/src/tabs/overview/licenceModel.test.js
```

Uncommitted panel integration draft:

```text
docs/REFERENCE.md
docs/TABS.md
go/internal/dashboard/panel_sources.go
go/internal/dashboard/panel_sources_test.go
ui/src/lib/panelSources.json
```

## Not verified

An independent read-only reviewer found no new concrete defects or missing
mandatory coverage in the features, models, routes, cube translation and cache
behavior. The reviewer did not run tests or verify live Cube compatibility.

No live Infoblox response or rendered UI was checked. The brief explicitly defers
UI components and prohibits running the dev server or rebuilding bundled assets.
The supplied live findings guided the fake-server query assertions. The complete
repository-wide Go and JS suites were not run; the changed Go packages and
specified JS files were run as shown above.
