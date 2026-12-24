package democleanup

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// API is the slice of the Infoblox REST client the demo needs. *rest.Client has it.
type API interface {
	GetEx(path string, params map[string]string) (any, int, error)
	Write(method, path string, body any, params map[string]string) (any, int, error)
}

// Event is one line of progress for the page.
type Event struct {
	Step  string `json:"step"`            // network, ip, vm, join, dns, prove, remove
	State string `json:"state,omitempty"` // start, ok, fail
	Line  string `json:"line,omitempty"`  // command output, secrets hidden
	Note  string `json:"note,omitempty"`  // a plain sentence for the reader
}

// Demo holds everything a run needs. Key is the bare Infoblox API key and
// BaseURL the portal it belongs to; both go to Terraform through its
// environment only.
type Demo struct {
	Store   Store
	Run     Runner
	API     API
	Key     string
	BaseURL string
	Cfg     Config
	Now     func() time.Time
}

var busy sync.Mutex // one teardown at a time on this machine

// ErrBusy is returned when another run is in progress.
var ErrBusy = errors.New("another demo teardown is already running")

// TerraformBin finds tofu, else terraform.
func TerraformBin() string {
	for _, b := range []string{"tofu", "terraform"} {
		if p, err := exec.LookPath(b); err == nil {
			return p
		}
	}
	return ""
}

func (d *Demo) secrets() redactor { return redactor{d.Key, d.Cfg.JoinToken} }

// Clean takes this demo's secrets out of a message that leaves the server.
func (d *Demo) Clean(s string) string { return d.secrets().clean(s) }

// keyVar is the variable the bloxone provider reads its API key from.
const keyVar = "BLOXONE_API_KEY"

func (d *Demo) tfEnv() []string {
	return []string{
		strings.Join([]string{keyVar, d.Key}, "="),
		"BLOXONE_CSP_URL=" + d.BaseURL,
		"TF_PLUGIN_CACHE_DIR=" + d.Store.pluginCache(),
		"TF_IN_AUTOMATION=1",
		"TF_INPUT=0",
	}
}

// tf runs one terraform command in dir and streams its output under step.
func (d *Demo) tf(ctx context.Context, step, dir string, emit func(Event), args ...string) error {
	bin := TerraformBin()
	if bin == "" {
		return errors.New("neither OpenTofu nor Terraform is installed")
	}
	_ = os.MkdirAll(d.Store.pluginCache(), 0o700)
	red := d.secrets()
	return d.Run.Run(ctx, Cmd{Name: bin, Args: append(args, "-no-color"), Dir: dir, Env: d.tfEnv()},
		emitTo(func(e Event) { e.Line = red.clean(e.Line); emit(e) }, step))
}

func (d *Demo) hostAt(ip string) (id string, created time.Time, mac string, n int, err error) {
	body, code, err := d.API.GetEx("/api/infra/v1/hosts", map[string]string{
		"_filter": fmt.Sprintf("ip_address==%q", ip), "_fields": "id,display_name,ip_address,created_at,mac_address"})
	if err != nil {
		return "", time.Time{}, "", 0, err
	}
	if code != 200 {
		return "", time.Time{}, "", 0, fmt.Errorf("portal answered %d", code)
	}
	rows, _ := asMap(body)["results"].([]any)
	if len(rows) != 1 {
		return "", time.Time{}, "", len(rows), nil
	}
	h := asMap(rows[0])
	t, _ := time.Parse(time.RFC3339Nano, str(h["created_at"]))
	return str(h["id"]), t, str(h["mac_address"]), 1, nil
}

// prove asks the new server, from the Proxmox host, for the Proxmox host's own
// name in the demo zone (expecting an authoritative answer) and for an outside name.
func emitTo(emit func(Event), step string) func(string) {
	return func(l string) {
		if strings.TrimSpace(l) != "" {
			emit(Event{Step: step, Line: l})
		}
	}
}

func asMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	if r, ok := m["result"].(map[string]any); ok && m["results"] == nil {
		return r
	}
	return m
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

func hostPath(id string) string {
	return "/api/infra/v1/hosts/" + url.PathEscape(strings.TrimPrefix(id, "infra/host/"))
}
func (d *Demo) tfOutput(ctx context.Context, dir, name string) (string, error) {
	var got []string
	err := d.Run.Run(ctx, Cmd{Name: TerraformBin(), Args: []string{"output", "-raw", name}, Dir: dir, Env: d.tfEnv()},
		func(l string) { got = append(got, l) })
	return strings.TrimSpace(strings.Join(got, "")), err
}
