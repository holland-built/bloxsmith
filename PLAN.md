# IP history and licence use

Work only on `feat/ip-licence` in this copy; commit locally, without pushing,
starting a dev server, or rebuilding `go/web`. UI components are out of scope.

1. Add and prove the IP history reader: CQID/IP filtering, IPv6, error versus
   empty, newest first, at most 200 rows, and no claim of complete history.
2. Add and prove independent V1 licence pool reads with bounded dates, latest
   groups, one-hour caching, honest failures, and no purchased amount or percent.
3. Register GET-only routes and groups; keep panel metadata and docs in step.
4. Add pure JS models and prove history wording and tokens-only licence output.
5. Run changed Go packages and JS tests, record all 12 named checks, and commit.

The brief supplies the approach and acceptance checks. Tests use fake upstreams;
live tenant queries and rendered components are not part of this job.

## Handoff

Backend, routes and pure JS implemented. All 12 numbered checks pass in the
working copy; full changed Go packages and 36 JS tests pass. The requested panel
registration conflicts with the existing UI/help coverage test while its UI is
deferred. Keep those five metadata/doc files as an uncommitted integration draft;
do not weaken that test. Details and exact results: `IPLICENCE-REPORT.md`.
