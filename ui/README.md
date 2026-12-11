# ui — Bloxsmith dashboard frontend

The Vite + React single-page app behind the Bloxsmith NOC dashboard. `src/App.jsx`
lazy-loads every tab in `src/tabs/`, so each one arrives as its own chunk on
first visit.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on `:8095`, proxying `/api` to the Go dev server on `:8090` |
| `npm test` | Client unit tests via `node --test` |
| `npm run lint` | oxlint |
| `npm run build` | Production build into `dist/` |

## Building for the binary

The Go binary serves the frontend from `go/web` (`go:embed all:web` in
`go/embed.go`), so a build only reaches the app once it is copied there. Step 1 of
the repo-root `SHIP.md`:

```bash
# build the UI, clear out the old copy, and copy the new one into the Go program's folder
cd ui && npm run build && cp -R dist/* ../go/web/
```

`bash scripts/check-ui-dist.sh`, and the release script, rebuild and fail if any file in `ui/dist` is missing from `go/web` or differs. Old hashed files may stay in `go/web`.
