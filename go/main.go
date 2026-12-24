package main

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"bloxsmith/internal/account"
	"bloxsmith/internal/ai"
	"bloxsmith/internal/audit"
	"bloxsmith/internal/cache"
	"bloxsmith/internal/config"
	"bloxsmith/internal/dashboard"
	demo "bloxsmith/internal/democleanup"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/freecheck"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/server"
	"bloxsmith/internal/store"
	"bloxsmith/internal/vault"
)

// instanceID mirrors server.py:72 _INSTANCE_ID = str(uuid4())[:8]: an 8-char
// id unique per process, changes on restart, pinned into every audit entry.
func instanceID() string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		return "00000000"
	}
	return hex.EncodeToString(b)
}

// version is overridden at build time via -ldflags "-X main.version=...".
var version = "0.0.0-poc"

// uiFS is the filesystem the frontend is served from. Normally the embedded copy
// (embed.go webFS); when WEB_DIR is set it is that directory on disk instead —
// dev live-reload (scripts/dev-serve.sh rebuilds ui/ into go/web in place, no
// recompile). Inert in prod: WEB_DIR is unset there, so the embed stays the
// default. staticHandler and cspPolicy both go through here so the CSP script
// hashes are always computed from the index.html this process actually serves.
func uiFS() fs.FS {
	if dir := os.Getenv("WEB_DIR"); dir != "" {
		return os.DirFS(dir)
	}
	sub, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	return sub
}

// staticHandler serves the frontend out of uiFS.
//
// /assets/* is named by content hash (Vite), so a changed file is a new URL and a
// cached copy can never be stale: those get a year and "immutable", and are sent
// gzipped when the browser asks. Before this every reload re-fetched about 1.15 MB
// of script, uncompressed, because everything carried no-store. Everything else —
// index.html above all, which names the current hashes — stays no-store
// (mirror server.py:6509-6512). The font lives under /assets/ too, hashed.
func staticHandler() http.Handler {
	if dir := os.Getenv("WEB_DIR"); dir != "" {
		log.Printf("dev: serving UI from disk WEB_DIR=%s (not embed)", dir)
	}
	fsys := uiFS()
	fileServer := http.FileServer(http.FS(fsys))
	zipped := &gzipFiles{fsys: fsys}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		switch {
		case strings.HasPrefix(name, "assets/") && fileExists(fsys, name):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			// The same URL is answered gzipped or plain, so a shared cache must
			// key on it either way.
			w.Header().Add("Vary", "Accept-Encoding")
			if zipped.serve(w, r, name) {
				return
			}
		default:
			w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		}
		fileServer.ServeHTTP(w, r)
	})
}

// acceptsGzip reads an Accept-Encoding value: gzip must be named and not refused
// with q=0 ("gzip;q=0" means the opposite of "gzip").
func acceptsGzip(header string) bool {
	for _, part := range strings.Split(strings.ToLower(header), ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.TrimSpace(name) != "gzip" {
			continue
		}
		q := strings.ReplaceAll(strings.TrimSpace(params), " ", "")
		return q != "q=0" && q != "q=0.0" && q != "q=0.00" && q != "q=0.000"
	}
	return false
}

func fileExists(fsys fs.FS, name string) bool {
	info, err := fs.Stat(fsys, name)
	return err == nil && !info.IsDir()
}

// gzipFiles compresses text assets once and keeps the result: the files are
// immutable for the life of the process, so there is nothing to invalidate.
type gzipFiles struct {
	fsys  fs.FS
	cache sync.Map // name -> []byte
}

var gzippable = map[string]bool{".js": true, ".css": true, ".svg": true, ".json": true}

// serve writes name gzipped and reports true, or reports false when the caller
// should fall back to the plain file server (client did not ask, a Range request,
// a type that is already compressed, or any read error).
func (g *gzipFiles) serve(w http.ResponseWriter, r *http.Request, name string) bool {
	ext := strings.ToLower(path.Ext(name))
	if !gzippable[ext] || r.Header.Get("Range") != "" || !acceptsGzip(r.Header.Get("Accept-Encoding")) {
		return false
	}
	var body []byte
	if v, ok := g.cache.Load(name); ok {
		body = v.([]byte)
	} else {
		raw, err := fs.ReadFile(g.fsys, name)
		if err != nil {
			return false
		}
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		if _, err := zw.Write(raw); err != nil || zw.Close() != nil {
			return false
		}
		body = buf.Bytes()
		g.cache.Store(name, body)
	}
	h := w.Header()
	h.Set("Content-Type", mime.TypeByExtension(ext))
	h.Set("Content-Encoding", "gzip")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
	return true
}

// securityHeaders wraps the whole mux so every response — static assets and API
// alike — carries a baseline set of browser hardening headers. The dashboard
// admin token lives in localStorage (ui/src/lib/authFetch.js), so the priorities
// are: (1) frame-ancestors 'none' + X-Frame-Options DENY to block clickjacking of
// the vault/provision controls, (2) connect-src 'self' + img-src 'self' data: to
// deny an injected script any outbound channel to exfiltrate the X-Auth-Token.
// style-src keeps 'unsafe-inline' because React writes component style props as
// inline style="" attributes and there is no bounded set of those to enumerate,
// but style-src-elem 'self' narrows that to what actually needs it: the
// attributes keep working (style-src-attr is not emitted, so it inherits the
// keyword) while an injected <style> block is refused on every browser that
// implements the CSP Level 3 split. data: covers Vite-inlined assets.
// script-src does NOT take 'unsafe-inline': the only inline script
// the shipped app has is index.html's theme bootstrap, and cspPolicy hashes it
// at startup so that one script is allowed by name and every other inline
// script — including an injected one — is refused.
//
// The policy is built once here rather than per request: this wraps every
// response, and it is a constant string for the life of the process.
func securityHeaders(next http.Handler) http.Handler {
	policy := cspPolicy()
	present := presentPolicy(policy)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		if isPresentPage(r.URL.Path) {
			h.Set("Content-Security-Policy", present)
		} else {
			h.Set("Content-Security-Policy", policy)
		}
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		// same-origin, not no-referrer: cross-origin destinations still get
		// nothing (identical leakage posture — and CSP connect-src/img-src
		// 'self' means there are no cross-origin destinations anyway), but the
		// dashboard's OWN requests now carry a Referer. That is the fallback
		// proof of same-origin for the httpx write guard on a browser too old
		// to send Sec-Fetch-Site (pre-March-2023); under no-referrer such a
		// browser had no way at all to prove itself and the provision/teardown
		// streams would 403. The document URL is the SPA shell (#tab hash) and
		// never carries the ?token=, so nothing secret rides along.
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func main() {
	// CLI: `bloxsmith --version`, `bloxsmith update [--check]`.
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--version", "-v":
			// fmt.Println, NOT the builtin println: the builtin writes to STDERR,
			// so `V=$(bloxsmith --version)` captured nothing at all. Requested
			// output belongs on stdout — a version string is the one piece of this
			// program's output most likely to be read by a script.
			//
			// It went unnoticed because every caller ran it for its visible side
			// effect rather than capturing it: CI's install steps just invoke it,
			// and the Homebrew formula's `system "#{bin}/bloxsmith", "--version"`
			// checks only the exit code. Found the moment a test tried to capture
			// it — the "nothing executes this" class, one layer down.
			fmt.Println("bloxsmith", version)
			return
		case "update":
			// Headless self-update for servers with no button: download the
			// newest release archive, verify its checksum and swap this binary.
			// It does NOT restart anything — this process is not a server, so
			// there is nothing in it to hand a port over to (apply.go,
			// completeApply). `--check` reports availability without applying.
			// `--help` prints usage.
			checkOnly := false
			for _, a := range os.Args[2:] {
				switch a {
				case "--check":
					checkOnly = true
				case "--help", "-h":
					updateUsage()
					return
				}
			}
			os.Exit(runUpdateCLI(checkOnly))
		case "vault-passphrase":
			// Move the auto-unlock passphrase into the macOS keychain so it stops
			// sitting in plaintext beside the vault it unlocks. See passcli.go.
			os.Exit(runPassCLI(os.Args[2:]))
		case "audit":
			// Offline verification of the tamper-evident chain, with nothing
			// running. Read-only by construction — see auditcli.go.
			os.Exit(runAuditCLI(os.Args[2:]))
		case "vault-backup":
			// Copy the whole state directory out into one gzipped tar. No
			// passphrase: vault.json is already encrypted. See vaultbackupcli.go.
			os.Exit(runVaultBackupCLI(os.Args[2:]))
		case "vault-restore":
			// Unpack a vault-backup archive back into the state directory. NOT
			// `restore-plan` below, which is unrelated and touches no files.
			// Requires `--confirm restore`. See vaultbackupcli.go.
			os.Exit(runVaultRestoreCLI(os.Args[2:]))
		case "healthcheck":
			// The container's health probe, and the only shape it can take: the
			// release image is gcr.io/distroless/static (Dockerfile.goreleaser),
			// which has no shell, no curl and no wget, so a Docker CMD-SHELL
			// healthcheck has nothing to run. The probe therefore has to be this
			// binary. See runHealthcheckCLI.
			os.Exit(runHealthcheckCLI(os.Args[2:]))
		case "restore-plan":
			// Read a teardown export back and print what would have to be
			// re-created, in dependency order. Offline and creates nothing —
			// named for what it produces, not what it does not do. See
			// restorecli.go.
			os.Exit(runRestoreCLI(os.Args[2:]))
		case "service":
			// `bloxsmith service install|uninstall|start|stop|status` — run as a
			// native background service (launchd / systemd / Windows SCM).
			os.Exit(runServiceCLI(os.Args[2:]))
		case "--help", "-h", "help":
			printUsage()
			return
		}
	}

	// --port/-p (foreground only): unmatched by the switch above, so "--port"
	// or "-p" as os.Args[1] already falls through to here rather than an
	// "unknown command" path. Set PORT in the real env BEFORE loadForegroundEnv
	// so it wins: config.Load's PORT precedence is real-env-first, and
	// loadForegroundEnv's .env loading is setdefault (never overwrites an
	// already-set real env var).
	if len(os.Args) > 1 {
		port, err := parsePortFlag(os.Args[1:])
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(2)
		}
		if port != "" {
			os.Setenv("PORT", port)
		}
	}

	// Foreground: the interactive path keeps the shell's environment, so the
	// developer .env files still apply. Precedence is first-wins (setdefault),
	// with the real environment always ahead of every file.
	loadForegroundEnv()

	// Captured before buildServer (which returns a nil *config.Config on
	// failure) so a bind failure can still name the port in its message.
	wantPort := os.Getenv("PORT")
	if wantPort == "" {
		wantPort = "8080"
	}

	srv, ln, cfg, err := buildServer()
	if err != nil {
		if isAddrInUse(err) {
			fmt.Fprintf(os.Stderr, "Port %s is already in use.\n", wantPort)
			fmt.Fprintln(os.Stderr, "Something else is on that port — often the Bloxsmith Docker stack (also 8080), or another Bloxsmith instance.")
			fmt.Fprintln(os.Stderr, "Start on a different port:  bloxsmith --port 9090   (or set PORT=9090)")
			os.Exit(1)
		}
		log.Fatal(err)
	}
	log.Printf("bloxsmith %s serving on http://localhost:%s", version, cfg.Port)
	if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

// updateUsage prints `bloxsmith update --help`. A function, like every other
// command's usage in this package, so a test can read what it actually says —
// inline in the dispatch switch it was unreachable, and it spent several
// releases promising a restart this path has never performed (#99).
func updateUsage() {
	fmt.Println("usage: bloxsmith update [--check]")
	fmt.Println("  downloads the latest GitHub release, verifies its signature and")
	fmt.Println("  checksum, and swaps this binary in place. --check only reports.")
	fmt.Println()
	fmt.Println("  It does NOT restart anything. A server already running — as a")
	fmt.Println("  service or in another terminal — keeps the OLD binary until you")
	fmt.Println("  restart it yourself (`bloxsmith service restart`, or stop and start")
	fmt.Println("  it). The in-app Update now button DOES hand over, because that is")
	fmt.Println("  the running server updating itself.")
}

// printUsage prints the top-level command summary for `bloxsmith --help`.
func printUsage() {
	fmt.Println("usage: bloxsmith [command]")
	fmt.Println("  (no command)              start the server (foreground) on http://localhost:$PORT")
	fmt.Println("  --port N, -p N            start on port N instead of 8080 (overrides $PORT)")
	fmt.Println("  update [--check]          download+verify+swap the latest release (restart it yourself)")
	fmt.Println("  service <cmd>             install|uninstall|start|stop|restart|status  (run at login)")
	fmt.Println("  audit verify             check the audit chain offline (0 intact, 1 tampered, 2 unchecked)")
	fmt.Println("  restore-plan FILE        read a teardown export and print what to re-create, in order")
	fmt.Println("  vault-backup FILE.tar.gz copy the state dir (vault.json + views + audit log) to one archive")
	fmt.Println("  vault-restore FILE.tar.gz --confirm restore   unpack that archive back into the state dir")
	fmt.Println("  vault-passphrase <cmd>   set|status|remove — keep the auto-unlock passphrase in the macOS keychain")
	fmt.Println("  healthcheck [--port N]   probe a running server's /healthz — exit 0 healthy, 1 not (Docker uses this)")
	fmt.Println("  --version, -v             print version")
	fmt.Println("  --help, -h, help          this help")
}

// healthcheckTimeout is how long the probe waits for the whole exchange. The
// route it calls does one os.Stat and marshals two fields, so anything slower
// than this is a server that is not answering rather than a server that is
// busy — which is the condition the probe is being run to detect. Kept below
// the compose healthcheck's own `timeout: 3s` so the failure is this process
// exiting 1 with a reason on stderr, rather than Docker killing it with none.
const healthcheckTimeout = 2 * time.Second

// runHealthcheckCLI is `bloxsmith healthcheck`: GET /healthz on the loopback
// address, exit 0 on 200 and 1 on anything else. It exists because the release
// image is distroless — no shell, no curl, no wget — so the only executable
// available to a Docker HEALTHCHECK is this binary itself.
//
// IT RESOLVES THE PORT THE WAY THE SERVER DOES, and that is the part most
// likely to be got wrong. Hardcoding 8080 would work in the image (which sets
// PORT=8080) and silently fail for every operator running `bloxsmith --port
// 9090` or with PORT in a .env — the probe would connect to nothing, report
// unhealthy, and be right about a server that was fine. So it walks the same
// three steps main() walks: --port/-p wins, then the .env files are loaded
// setdefault-style, then config.Load applies the PORT-or-8080 default. Only
// cfg.Port is read from the result, and cfg.Port does not depend on the dir
// argument, which is why "." is passed rather than re-deriving the executable's
// directory.
//
// It always talks to 127.0.0.1 and never to cfg.Host: the probe runs beside the
// server (same container, same machine), and the image binds HOST=0.0.0.0,
// which is not an address you can connect to. Loopback also means the Host
// header is `127.0.0.1:PORT`, which is permanently in the Host allowlist — the
// /healthz exemption in internal/httpx is for the OTHER probers, not this one.
func runHealthcheckCLI(args []string) int {
	for _, a := range args {
		if a == "--help" || a == "-h" {
			fmt.Println("usage: bloxsmith healthcheck [--port N]")
			fmt.Println("  GET /healthz on http://127.0.0.1:$PORT and report the result as an")
			fmt.Println("  exit code: 0 healthy, 1 unreachable or not 200. Prints nothing when")
			fmt.Println("  healthy. This is what the Docker healthcheck runs.")
			return 0
		}
	}
	port, err := parsePortFlag(args)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	if port != "" {
		os.Setenv("PORT", port)
	}
	loadForegroundEnv()
	return healthcheckAt("http://127.0.0.1:" + config.Load(".").Port + "/healthz")
}

// healthcheckAt performs the probe against one URL and returns the exit code.
// Split out from the flag/env resolution above so a test can point it at a real
// httptest server, and at a port with nothing on it, without touching the
// process environment.
func healthcheckAt(url string) int {
	client := &http.Client{Timeout: healthcheckTimeout}
	resp, err := client.Get(url)
	if err != nil {
		// The common case here is connection refused — no server. Printing it
		// is the whole diagnostic an operator gets from `docker inspect`'s
		// health log, so it goes to stderr rather than being swallowed.
		fmt.Fprintf(os.Stderr, "healthcheck: %v\n", err)
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintf(os.Stderr, "healthcheck: %s returned %s\n", url, resp.Status)
		return 1
	}
	return 0
}

// parsePortFlag scans args (os.Args[1:]) for a --port/-p flag in any of the
// "--port N", "--port=N", "-p N", "-p=N" forms. Returns "" with a nil error
// when the flag is absent. err is non-nil only when the flag IS present but
// its value isn't a valid 1-65535 port.
func parsePortFlag(args []string) (string, error) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		var val string
		switch {
		case a == "--port" || a == "-p":
			if i+1 >= len(args) {
				return "", fmt.Errorf("--port requires a value")
			}
			val = args[i+1]
		case strings.HasPrefix(a, "--port="):
			val = strings.TrimPrefix(a, "--port=")
		case strings.HasPrefix(a, "-p="):
			val = strings.TrimPrefix(a, "-p=")
		default:
			continue
		}
		if !validPort(val) {
			return "", fmt.Errorf("invalid --port %s: must be 1-65535", val)
		}
		return val, nil
	}
	return "", nil
}

// validPort reports whether s parses as a port number in the valid TCP range.
func validPort(s string) bool {
	n, err := strconv.Atoi(s)
	return err == nil && n >= 1 && n <= 65535
}

// isAddrInUse reports whether err is a bind failure because the address is
// already in use (as opposed to any other listen error). errors.Is with
// syscall.EADDRINUSE covers unix; Windows returns WSAEADDRINUSE, which isn't
// visible to errors.Is without a platform-specific build, so a string match
// on the common wordings (including Windows' own phrasing) covers it without
// adding a GOOS-specific file.
func isAddrInUse(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, syscall.EADDRINUSE) {
		return true
	}
	msg := err.Error()
	return strings.Contains(msg, "address already in use") ||
		strings.Contains(msg, "in use") ||
		strings.Contains(msg, "Only one usage of each socket address")
}

// loadForegroundEnv loads the .env files that only make sense with a real cwd
// and a real user session: the current directory, and then the shared config
// dir the service also reads. First-wins, and the real environment is always
// ahead of both (config.LoadDotEnv is setdefault).
//
// There used to be a third entry, FIRST in the list, hardcoding one developer's
// absolute home path (#95). It shipped: `-trimpath` scrubs the 896 build-machine
// paths the compiler embeds and cannot touch a string the source declares, so
// every release carried exactly that one. It was also redundant — what actually
// loads the repo's .env while you are working in the repo is the cwd entry
// below, since `go run` builds into a temp directory and an installed binary
// lives somewhere else entirely.
//
// DELIBERATELY NOT REPLACED with the exe-dir entry the four CLI commands use
// (auditcli.go, passcli.go, restorecli_apply.go, vaultbackupcli.go). Those
// resolve a directory at runtime and have always done so; adding one here would
// be a NEW precedence — a .env sitting beside the binary would start outranking
// the one in the directory the operator is standing in — and that is a
// behaviour change, not the removal of a leak. Deleting the line restores the
// foreground path to exactly what it does today minus the hardcoded entry.
func loadForegroundEnv() {
	config.LoadDotEnv(".env")
	config.LoadServiceEnv()
}

// buildServer wires the whole application and returns a graceful *http.Server
// bound to a listener, ready to Serve. Both the foreground path (main) and the
// service path (service.go program.Start) call this, so there is exactly one
// place where the app is assembled. Environment loading happens BEFORE this is
// called and differs per path — that is the only difference between the two.
func buildServer() (*http.Server, net.Listener, *config.Config, error) {
	// Binary's own directory — vault fallback + templates default.
	dir := "."
	if exe, err := os.Executable(); err == nil {
		dir = filepath.Dir(exe)
	}
	cfg := config.Load(dir)

	// Vault (Phase 1a) + auto-unlock from env (server.py:6538-6553).
	v := vault.New(vault.ResolveFile(cfg.VaultDir, dir))
	v.BaseURL = cfg.BaseURL
	// Where the auto-unlock passphrase comes from, and SAYING so. "vault unlocked"
	// on its own never told an operator whether the plaintext .env they thought
	// they had removed was still the thing being used. See
	// internal/vault/keychain.go for what the keychain option does and does not buy.
	pass, passSrc, passWarn := vault.ResolvePassphrase(v.Path(), cfg.VaultPassphrase, cfg.VaultPassphraseFile)
	if passWarn != "" {
		log.Printf("[vault] %s", passWarn)
	}
	// Whether this start opened the vault with no person present, which is what
	// the next restart after an overnight update will depend on.
	autoUnlocked := false
	if pass != "" {
		log.Printf("[vault] auto-unlock passphrase source: %s", passSrc)
		if _, err := v.AutoUnlock(pass); err != nil {
			log.Printf("vault auto-unlock: %v", err)
		} else {
			autoUnlocked = true
		}
	}

	// Single mutable auth slot: active tenant key, else env API_KEY.
	auth := rest.NewAuth(cfg.APIKey, v.ActiveKey)
	// Every read is offered to the Infoblox MCP first (internal/mcp/route.go);
	// the API answers when the MCP cannot, and the screen says why. The router
	// keeps one MCP client per credential, so an MCP call always carries the
	// same key as the request it serves.
	mcpRouter := mcp.NewRouter(cfg.MCPURL)
	restClient := rest.New(cfg.BaseURL, auth).WithRouter(mcpRouter)

	// Phase 1d read path: shared TTL cache + the dashboard/hub fetchers on the
	// same rest proxy. The MCP client is built for the later search (1e) / AI
	// (1h) phases; /api/data itself uses REST (the parquet path is broken).
	sharedCache := cache.New()
	// Previews of new networks and addresses reuse one read of what is in use
	// for a short time (freecheck.PreviewTTL); a tenant switch rotates this
	// cache and so drops it.
	freecheck.UseCache(sharedCache)

	// Multi-account switcher, plus the coordinated auth reset the vault runs on a
	// tenant mutation (SetActive/add-first/remove-active/update-active-key/
	// unlock/lock/reset): clear the portal Bearer override, reset the account
	// switcher's active state, and Rotate() the cache (fence in-flight fetches +
	// drop prior-tenant rows). Portal /api/switch-account keeps its own override
	// and only Rotates — it is intentionally NOT cleared here.
	acct := account.New(cfg.BaseURL, auth, sharedCache)
	// THE ORDER IS DELIBERATE, and it is ordered by how long each step can BLOCK
	// rather than by how the sentence above reads.
	//
	// This callback runs after the vault has committed the new tenant and
	// released its mutex (vault.rotateAuth explains why it cannot run inside it).
	// So there is a window in which the new tenant is live while these three
	// have not yet caught up, and the job here is to make that window short for
	// the things that leak across tenants.
	//
	// SetOverride and the first Rotate are in-memory and effectively instant.
	// ResetActive is NOT: it takes account.Manager's mutex, which that package
	// holds across an outbound CSP request in cspJSON. A tenant switch landing
	// while an account list is in flight therefore waits on the network, and
	// putting the cache Rotate behind that wait would keep serving PRIOR-TENANT
	// rows for the whole of it. Rotating first drops them immediately.
	//
	// InvalidateOverride rather than SetOverride(""), and the difference is the
	// whole of the stale-JWT fix. A bare clear can be UNDONE by an account switch
	// already in flight: it is inside its POST to /v2/session/account_switch, and
	// it publishes a JWT minted for an account belonging to the tenant being left
	// as soon as that returns. Clearing first does not stop a write that lands
	// after.
	//
	// Bumping the epoch does. The switch reads the epoch before its round trip
	// and can only publish while it is unchanged, so a switch spanning a tenant
	// transition is refused outright — and there is no instant at which the old
	// tenant's credential is visible to withPinnedTenant.
	//
	// ResetActive clears the override again under account.Manager's own mutex.
	// That is belt to this braces now rather than the load-bearing part: it
	// keeps the slot empty even for a future caller that reaches SetOverride
	// without an epoch.
	//
	// The second Rotate fences anything that started during that wait: a fetch
	// admitted between the first Rotate and ResetActive belongs to the old
	// generation and must not be allowed to populate the new one. Rotate only
	// bumps a generation, so doing it twice costs nothing worth measuring.
	v.SetAuthReset(func() {
		auth.InvalidateOverride()
		sharedCache.Rotate()
		acct.ResetActive()
		sharedCache.Rotate()
	})

	dash := dashboard.New(restClient, sharedCache)
	// Axur is a separate vendor on a separate credential, so it gets its own
	// rest.Auth. Its two sources are the vault's stored Axur key (the "active"
	// resolver) and AXUR_API_KEY (the fallback), which makes the precedence
	// vault-over-environment — the same order LLMCreds already uses for the AI
	// key. One rule in the app beats two.
	//
	// The account-switch override slot on THIS Auth is never written, because
	// this Auth is never handed to account.Manager or vault.SetAuthReset. That
	// is what keeps an Infoblox account switch from changing which Axur
	// credential goes out: nothing holds a reference that could call SetOverride
	// on it. An Axur key belongs to the deployment, not to a tenant.
	//
	// config.AxurAuth normalizes BOTH sources through one rule, so a bare token
	// typed into Settings behaves exactly like a bare token in the environment.
	// Doing it here rather than inside rest.Auth is deliberate: rest.Auth is
	// shared with the Infoblox proxy, and a normalization living there would
	// quietly rewrite that credential too.
	//
	// The client is built unconditionally now. It used to be nil whenever no env
	// key was set, which cannot work once a key can also arrive from a vault
	// unlock minutes later — the process would need a restart to notice. "Is
	// anything configured?" is answered per request instead, by
	// dashboard.FetchAxurTickets, which resolves the slot exactly once.
	dash.Axur = rest.New(cfg.AxurBaseURL, rest.NewAuth(cfg.AxurAPIKey, func() string {
		return config.AxurAuth(v.AxurKey())
	}))
	// So a shut vault reads as "vault locked" and never as "not configured".
	//
	// Exists() first, and it is not belt-and-braces. IsUnlocked() is false for a
	// vault that has never been created, so !IsUnlocked() alone told a brand-new
	// install with no Axur key "Vault locked — unlock to read Axur": there was no
	// vault, nothing was locked, and the honest answer was "not configured".
	// Measured against a running server, not reasoned about.
	dash.AxurLocked = func() bool { return v.Exists() && !v.IsUnlocked() }
	dash.AxurCustomer = cfg.AxurCustomerKey
	// Kentik's login lives only in the vault (Settings, under Kentik). Read per
	// lookup, so saving it takes effect without a restart.
	dash.KentikCreds = v.KentikCreds
	dash.KentikLocked = func() bool { return v.Exists() && !v.IsUnlocked() }
	if cfg.AxurAPIKey != "" {
		log.Printf("axur: credential from AXUR_API_KEY (%s); a key saved in the vault overrides it", cfg.AxurBaseURL)
	} else {
		log.Printf("axur: no AXUR_API_KEY — the panel uses the vault's Axur key, set under Settings (%s)", cfg.AxurBaseURL)
	}
	// The MCP client backs the Phase 1h AI tool loop (dashboard.RunAITool);
	// /api/data itself uses REST (the parquet path is broken).
	dash.Mcp = mcp.New(cfg.MCPURL, auth.Value)
	// A request's copy of the service (Service.With) gets the MCP client for
	// the key the request was pinned to, never the live one.
	dash.McpFor = mcpRouter.ClientFor

	// Phase 1c local state stores, on the same dir as vault.json (server.py:2424
	// _STATE_DIR = dirname(VAULT_FILE)), so they share the mounted volume.
	stateDir := filepath.Dir(v.Path())
	// The audit chain's trust root deliberately does NOT live in stateDir: that
	// is where audit_log.jsonl itself is, and a key stored beside the log it
	// signs is no key at all. Default is the per-user config directory; AUDIT_KEY
	// / AUDIT_KEY_FILE move it off the machine entirely. A failure to resolve it
	// is not fatal — entries are still recorded, unsigned, and Verify() reports
	// could-not-verify rather than "intact". See internal/audit/key.go.
	auditTrustDir := cfg.AuditTrustDir
	if auditTrustDir == "" {
		d, err := audit.DefaultTrustDir()
		if err != nil {
			log.Printf("[audit] no default trust directory: %v (set AUDIT_TRUST_DIR or AUDIT_KEY)", err)
		}
		auditTrustDir = d
	}
	auditLog := audit.New(
		filepath.Join(stateDir, "audit_log.jsonl"), "app-v"+version, instanceID(),
		audit.Options{TrustDir: auditTrustDir, Key: cfg.AuditKey, KeyFile: cfg.AuditKeyFile},
	)
	if err := auditLog.KeyError(); err != nil {
		log.Printf("[audit] the audit chain is UNSIGNED: %v", err)
	} else if err := auditLog.Adopt(); err != nil {
		// Adopt refuses on an already-broken chain, which is a finding, not a
		// startup failure: the server keeps running and /api/audit/log shows it.
		log.Printf("[audit] chain not sealed: %v", err)
	}
	st := store.New(stateDir)

	// WHO THE UNLOCK THROTTLE THINKS A CLIENT IS. Unset (the default), the peer
	// address — unchanged from before this setting existed. Set, the front ends
	// whose X-Forwarded-For may be believed, which is what stops a proxied
	// deployment from collapsing every client into one rate-limit bucket.
	//
	// BOTH OUTCOMES ARE LOGGED, and the warning is the important one: an entry
	// that does not parse leaves the server looking configured while silently
	// keying on the proxy's own address again, and the first symptom of that is
	// every operator locked out at once by someone else's wrong guesses.
	trustedProxies, proxyWarn := httpx.ParseTrustedProxies(cfg.TrustedProxies)
	if proxyWarn != "" {
		log.Printf("[proxy] %s", proxyWarn)
	} else if !trustedProxies.Empty() {
		log.Printf("[proxy] trusting X-Forwarded-For from %s, for the unlock throttle only — "+
			"the loopback/CSRF check and the audit actor still use the peer address", trustedProxies)
	}
	unlockThrottle := httpx.NewUnlockThrottle()
	unlockThrottle.Proxies = trustedProxies

	guard := &httpx.Guard{
		Token:         cfg.DashboardToken,
		Port:          cfg.Port,
		MutatingPaths: httpx.DefaultMutatingPaths(),
		// Host/AllowedHosts seed the DNS-rebinding gate (httpx.HostGuard):
		// the Host header must name something this bind actually serves.
		Host:         cfg.Host,
		AllowedHosts: cfg.AllowedHosts,
		// Who can reach the port: docker-compose forwards its BIND, the image
		// sets the container flag. See Guard.reachableBeyondHost.
		PublishedBind: strings.TrimSpace(os.Getenv("PUBLISHED_BIND")),
		InContainer:   os.Getenv("BLOXSMITH_IN_CONTAINER") != "",
		// _write_guard AUDIT HOOK (server.py:4968): every authorized mutation
		// appends a "write-authorized" entry to the hash chain. auditLog.Append
		// itself logs on refusal (a corrupt chain), but this call site logs too
		// so a lost write-authorized entry is tied to the request that caused
		// it, instead of discarding the error and losing that context.
		Audit: func(event, actor, method, path string) {
			if _, err := auditLog.Append(event, actor, map[string]any{"method": method, "path": path}); err != nil {
				log.Printf("[audit] failed to record %q %s %s: %v", event, method, path, err)
			}
		},
	}

	if note := guard.StartupNote(); note != "" {
		log.Printf("[auth] %s", note)
	}

	overnight := &autoUpdater{
		path:    filepath.Join(stateDir, autoSettingsFile),
		version: version,
		now:     time.Now,
		started: startTime,
		apply:   applyLatestWith,
		audit: func(event, actor string, detail map[string]any) {
			if _, err := auditLog.Append(event, actor, detail); err != nil {
				log.Printf("[audit] failed to record %q: %v", event, err)
			}
		},
		unavailable: func() string {
			return autoUnavailable(server.InContainer(), cfg.UpdateCheckDisabled)
		},
		needsPassphrase: func() bool { return v.Exists() && !autoUnlocked },
		vaultLocked:     func() bool { return v.Exists() && !v.IsUnlocked() },
		begin:           progress.begin,
		finish: func(err error) {
			if err != nil {
				progress.fail(err)
				return
			}
			progress.release()
		},
	}

	deps := &server.Deps{
		Cfg:       cfg,
		Vault:     v,
		Rest:      restClient,
		Auth:      auth,
		Guard:     guard,
		Audit:     auditLog,
		Store:     st,
		Cache:     sharedCache,
		Dashboard: dash,
		StateDir:  stateDir,
		Edit:      edit.New(restClient),
		Provision: provision.New(restClient, cfg.TemplatesDir),
		AI:        ai.New(llmCreds{cfg: cfg, v: v}, dash, st),
		Account:   acct,
		// The lock on the vault's front door. POST /api/vault/unlock is
		// reachable with no credential — that is what unlocking means — and
		// each call costs a 128 MiB scrypt derive, so it is rate limited per
		// client and serialised process-wide. Built here, once, so the limit
		// is visible in the assembly rather than buried in a route.
		// See internal/httpx/unlock_throttle.go.
		UnlockThrottle: unlockThrottle,
		Version:        version,
		Static:         staticHandler(),
		UpdateCheck:    updateCheckHandler(cfg),
		UpdateApply:    applyUpdateHandler,
		UpdateProgress: updateProgressHandler,
		UpdateAuto:     overnight.handler,
		UpdateStatus: func() any {
			// Lightweight, non-blocking update object embedded in /api/vault/status
			// (Python embeds update_status(); the network refresh happens on the
			// dedicated /api/update/check route).
			return map[string]any{
				"current":       version,
				"latest":        "",
				"available":     false,
				"url":           "",
				"checkDisabled": cfg.UpdateCheckDisabled,
				"selfUpdate":    true,
			}
		},
	}
	overnight.closeGate, overnight.reopenGate = deps.CloseForUpdate, deps.ReopenAfterUpdate
	// Before any request: a demo left "building" by a crash would otherwise
	// make Update now refuse forever.
	if strings.TrimSpace(stateDir) != "" {
		if err := (demo.Store{Dir: filepath.Join(stateDir, "demo")}).Recover(time.Now); err != nil {
			log.Printf("demo run recovery: %v", err)
		}
	}
	handler := server.New(deps)

	// A graceful *http.Server (not http.ListenAndServe) so the self-updater can
	// Shutdown() the listener and hand the port to its successor cleanly.
	// HostGuard is outermost: a DNS-rebound request is rejected before any
	// handler, static asset or CORS reflection sees it.
	srv := &http.Server{Handler: securityHeaders(guard.HostGuard(handler))}
	shutdownServer = srv.Shutdown
	// Bind cfg.Host (HOST env), not all-interfaces: the laptop/service default
	// "localhost" stays loopback-only (never expose an auto-unlocked, no-login
	// dashboard to the LAN), while the Docker image sets HOST=0.0.0.0 to be
	// reachable through its published port. Previously this bound ":"+port
	// (all interfaces) and ignored HOST entirely.
	ln, err := listenWithRetry(cfg.Host+":"+cfg.Port, 5*time.Second)
	if err != nil {
		return nil, nil, nil, err
	}
	overnight.start()
	return srv, ln, cfg, nil
}

// listenWithRetry binds addr, retrying briefly if the port is momentarily still
// held by a predecessor mid-handoff (self-update restart). Any bind error is
// retried until the deadline, so the successor grabs the socket the instant the
// old process releases it instead of dying on EADDRINUSE.
func listenWithRetry(addr string, within time.Duration) (net.Listener, error) {
	deadline := time.Now().Add(within)
	for {
		ln, err := net.Listen("tcp", addr)
		if err == nil {
			return ln, nil
		}
		if time.Now().After(deadline) {
			return nil, err
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// llmCreds resolves the LLM api-key/base/model live, with the vault-over-env
// precedence server.py applies on unlock (server.py:2790-2792): a value set in
// the vault overrides the env-derived default.
type llmCreds struct {
	cfg *config.Config
	v   *vault.Vault
}

// LLMEffort is the reasoning effort saved in Settings, "" for none.
func (c llmCreds) LLMEffort() string {
	if c.v == nil {
		return ""
	}
	return c.v.LLMEffort()
}

func (c llmCreds) LLM() (key, base, model string) {
	key, base, model = c.cfg.LLMAPIKey, c.cfg.LLMBaseURL, c.cfg.LLMModel
	if c.v != nil {
		// Read the mutable vault LLM state through the lock-guarded accessor —
		// never the raw fields — so a concurrent unlock/lock/set can't race us.
		g, b, m := c.v.LLMCreds()
		if g != "" {
			key = g
		}
		if b != "" {
			base = b
		}
		if m != "" {
			model = m
		}
	}
	return
}

// updateCheckHandler builds the real /api/update/check (Phase 0): reaches
// GitHub, through checkUpdate's cache (update.go).
//
// DISABLE_UPDATE_CHECK (cfg.UpdateCheckDisabled) is honoured HERE, which is
// what makes it an off-switch at all: until 2026-08-01 the flag was read into
// config and reported in /api/vault/status but never consulted on this path,
// so the documented opt-out did nothing and the check still fired.
//
// A disabled check is NOT "you are on the newest version". It returns the one
// fact the server actually knows without a network call — the running version
// — plus checkDisabled:true, and no error (nothing failed; the operator turned
// it off). latest stays empty and available stays false because nothing was
// looked up, which is why checkDisabled has to be in the response for the
// caller to tell the two apart. The UI already guards on it
// (UpdateButton.jsx:122) and renders nothing at all — not "up to date".
//
// ?force=1 marks the request as a DELIBERATE user action and skips the cached
// answer (see checkUpdateForce). It is opt-in and affirmative-only, so the
// background poll — which sends no parameter — keeps the cache it was built
// for. The off-switch is still checked FIRST and above: force means "ask
// GitHub now rather than remember", never "ask GitHub after the operator said
// not to".
func updateCheckHandler(cfg *config.Config) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if cfg.UpdateCheckDisabled {
			_ = json.NewEncoder(w).Encode(updateStatus{
				Current: version, SelfUpdate: true, CheckDisabled: true,
			})
			return
		}
		st, err := checkUpdateForce(truthyParam(r.URL.Query().Get("force")))
		if err != nil {
			log.Printf("update check: %v", err)
		}
		_ = json.NewEncoder(w).Encode(st)
	}
}

// truthyParam reads an affirmative query-string flag. Absent, empty, "0" and
// "false" all mean no — the default has to be the cheap path, because a typo
// in a query string must not silently start spending GitHub's allowance.
func truthyParam(v string) bool {
	switch strings.ToLower(v) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
