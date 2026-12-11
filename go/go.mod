module bloxsmith

// Raised from 1.26.3 to 1.26.6 on 2026-08-14. Not housekeeping: govulncheck
// went red on master with four REACHABLE standard-library advisories —
// GO-2026-6218 (net/url), GO-2026-6090 (crypto/tls), GO-2026-6089 (net/http)
// and GO-2026-5972 — every one of them "Fixed in ...@go1.26.6". `go-version:
// '1.26.x'` in both workflows resolves to the newest patch, but the jobs run
// with GOTOOLCHAIN=local, so the version named HERE is the one that decides.
// Leaving this at 1.26.3 meant the toolchain fix could never arrive.
//
// Raised from 1.26.6 to 1.26.9 on 2026-10-10 for the same reason: govulncheck
// found ten reachable standard-library advisories, GO-2026-6603 to GO-2026-6617
// (net/http, net/textproto, crypto/tls), every one "Fixed in ...@go1.26.9". The
// exact pins in the workflows move with this line.
//
// Raised from 1.26.9 to 1.26.10 on 2026-10-21 for the same reason: govulncheck
// found GO-2026-6809 (crypto/x509), reachable through http.Server.Serve, "Fixed in
// crypto/x509@go1.26.10".
//
// Raised from 1.26.10 to 1.26.11 on 2026-11-11 for the same reason: govulncheck
// found GO-2026-6859 (net/http), reachable through the server's response
// writers, "Fixed in net/http@go1.26.11".
//
// Raised from 1.26.11 to 1.26.12 on 2026-12-10: govulncheck flagged
// GO-2026-7049, 7051 and 7052 in net/http, "Fixed in net/http@go1.26.12".
go 1.26.12

require (
	github.com/fernet/fernet-go v0.0.0-20240119011108-303da6aec611
	github.com/kardianos/service v1.3.0
	github.com/minio/selfupdate v0.6.0
	golang.org/x/crypto v0.60.0
	golang.org/x/net v0.64.0
	golang.org/x/sys v0.51.0
	golang.org/x/term v0.48.0
	gopkg.in/yaml.v3 v3.0.1
)

require aead.dev/minisign v0.3.0 // indirect
