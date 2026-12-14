package server

import (
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/netip"
	"strconv"
	"strings"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/freecheck"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/sse"
)

// registerProvisionRoutes wires the Phase 1g provisioning engines + SSE streams
// (server.py do_GET 5431-5739 for the 5 streams + /api/templates, do_POST
// 6174-6281 for validate/block/teardown/retag/drift). The central write-guard
// (server.New) already gated every mutating path and logged "write-authorized";
// these handlers add the per-route RBAC gate, the engine call, the SSE framing,
// and the explicit action audit entry, exactly as Python does.
func (d *Deps) registerProvisionRoutes(mux router) {
	mux.HandleFunc("GET /api/templates", d.templatesList)
	mux.HandleFunc("GET /api/provision/stream", d.provisionSubnetStream)
	mux.HandleFunc("GET /api/provision/site/stream", d.provisionSiteStream)
	mux.HandleFunc("GET /api/provision/seed-demo/stream", d.provisionSeedDemoStream)
	mux.HandleFunc("GET /api/teardown/site/stream", d.teardownSiteStream)
	mux.HandleFunc("GET /api/teardown/seed-demo/stream", d.teardownSeedDemoStream)

	mux.HandleFunc("POST /api/templates/validate", d.body(d.templatesValidate))
	mux.HandleFunc("POST /api/provision/block", d.body(d.provisionBlock))
	mux.HandleFunc("POST /api/teardown/block", d.body(d.teardownBlock))
	mux.HandleFunc("POST /api/retag/block", d.body(d.retagBlock))
	mux.HandleFunc("POST /api/drift/check", d.body(d.driftCheck))
}

// --- helpers -----------------------------------------------------------------

// queryM flattens the query string to a single-value map, matching Python's
// `{k: v[0] for k, v in parse_qs(qs).items()}` (server.py:5437).
func queryM(r *http.Request) provision.M {
	out := provision.M{}
	for k, v := range r.URL.Query() {
		if len(v) > 0 {
			out[k] = v[0]
		}
	}
	return out
}

// bstr is Python `str(body.get(k, "")).strip()` for scalar body/template values.
func bstr(b map[string]any, k string) string {
	v := b[k]
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s)
	}
	return strings.TrimSpace(provision.PyStr(v))
}

// sseCORS binds the reflected-origin header setter for a stream response.
func (d *Deps) sseCORS(w http.ResponseWriter, r *http.Request) func() {
	return func() { d.Guard.SendCORSOrigin(w, r) }
}

// --- GET /api/templates (server.py:5498) -------------------------------------

func (d *Deps) templatesList(w http.ResponseWriter, r *http.Request) {
	defer d.recoverEdit(w, r, "/api/templates")
	list, err := d.prov(r).ListTemplates()
	if err != nil {
		d.logExc("/api/templates", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	d.json(w, r, 200, list)
}

// --- GET /api/provision/stream (server.py:5431) ------------------------------
// Self-service subnet wizard SSE. Operator-gated. Uses the REST client directly
// (a single nextavailablesubnet allocate + optional reverse zone), not the
// template engine.

func (d *Deps) provisionSubnetStream(w http.ResponseWriter, r *http.Request) {
	qp := queryM(r)
	block := strings.TrimSpace(provision.PyStr(qp["block"]))
	cidr := strings.TrimSpace(provision.PyStr(qp["cidr"]))
	if cidr == "" {
		cidr = "24"
	}
	name := strings.TrimSpace(provision.PyStr(qp["name"]))
	comment := strings.TrimSpace(provision.PyStr(qp["comment"]))
	makeZone := provision.PyStr(qp["make_zone"]) == "1"
	dry := provision.TruthyDry(qp["dry"])
	// The gate has already checked this; with the setting off it was removed.
	ref := strings.TrimSpace(provision.PyStr(qp["change_ref"]))

	d.stream(w, r, "operator", func(emit sse.Emit) {
		// Extra detail merged into the provision-subnet-error row by the tail below.
		// It carries the PHASE the run died in, because the two phases leave the
		// tenant in opposite states: an "allocate" failure created nothing, while a
		// "reverse-zone" failure leaves a real subnet behind (and is accompanied by
		// its own provision-subnet success row naming it). Without this field the two
		// are one indistinguishable event name in a log nobody can amend.
		var errDetail map[string]any

		err := func() error {
			if d.refuseStream(r, qp, dry, "made", emit) {
				return nil
			}
			// Read first, so a switch during the check is refused later.
			account, _ := d.requestIdentity(r)
			if block == "" {
				emit(map[string]any{"error": "block is required"})
				return nil
			}
			// `block` is a query-string parameter and used to be concatenated
			// straight into the outgoing allocation path below. Go's transport does
			// not clean ".." out of a request path, so a crafted block reached an
			// arbitrary CSP path under the server's own tenant key — the same escape
			// already closed for the DELETE routes (see editDelete). The UI's Block
			// select sends a full-form id from GET /api/ipam/blocks, which
			// ObjectPath maps to a byte-identical path, so nothing legitimate moves.
			//
			// Refused before the dry branch, so a preview cannot claim it would
			// create something in a "block" the live run will reject.
			blockPath, perr := edit.ObjectPath("ipam/address_block", block)
			if perr != nil {
				emit(map[string]any{"error": "invalid block id"})
				return nil
			}
			emit(map[string]any{"step": fmt.Sprintf("Resolving block %s…", block)})
			if dry {
				// The preview names the subnet the live run would most likely create,
				// worked out from the block's own contents by guessNextSubnet (which
				// says why Infoblox's look-only call cannot be used). Only reads are
				// sent. A preview's failures are emitted here and return nil: nothing
				// was written, so no provision-subnet-error row belongs in the log
				// (see the tail below).
				cidrN, ok := parseIntStr(cidr)
				if !ok {
					emit(map[string]any{"error": fmt.Sprintf("invalid CIDR prefix %q", cidr)})
					return nil
				}
				blockNet, next, warns, checked, skipped, gerr := guessNextSubnet(d.restFor(r), blockPath, block, cidrN)
				if gerr != nil {
					// The check could not run, so nothing is offered: the done frame
					// carries no subnet, only check_failed and the plain reason.
					msg := gerr.Error()
					if ue, ok := gerr.(*rest.UpstreamError); ok {
						msg = ue.Public()
					}
					msg = "Couldn't check which addresses are free, so no network is offered. " + msg
					emit(map[string]any{"step": "[DRY-RUN] " + msg})
					emit(map[string]any{"done": true, "check_failed": true, "message": msg, "subnet": nil})
					return nil
				}
				if cidrN < blockNet.Bits() || cidrN > blockNet.Addr().BitLen() {
					emit(map[string]any{"error": fmt.Sprintf("a /%d does not fit in block %s", cidrN, blockNet)})
					return nil
				}
				if !next.IsValid() {
					emit(map[string]any{"error": fmt.Sprintf("no free /%d left in block %s", cidrN, blockNet),
						"checked": checked.Map(), "skipped": freecheck.SkipList(skipped)})
					return nil
				}
				addr := next.Addr().String()
				emit(map[string]any{"step": fmt.Sprintf("[DRY-RUN] Would create %s (probably; Infoblox makes the "+
					"final pick) in block %s; %s", next, blockNet, checked.Age())})
				if makeZone {
					if fqdn, ferr := provision.CidrToReverseZone(addr, cidrN); ferr == nil {
						emit(map[string]any{"step": "[DRY-RUN] Would create DNS zone " + fqdn})
					} else {
						emit(map[string]any{"error": "the reverse DNS zone name could not be worked out: " + ferr.Error()})
						return nil
					}
				}
				emit(map[string]any{"done": true, "account": account, "subnet": map[string]any{"id": nil, "address": addr, "cidr": cidrN},
					"checked": checked.MapWith(warns), "skipped": freecheck.SkipList(skipped), "warnings": freecheck.WarnList(warns)})
				return nil
			}
			cidrN, ok := parseIntStr(cidr)
			if !ok {
				return fmt.Errorf("invalid literal for int() with base 10: '%s'", cidr)
			}
			var body any
			if name != "" || comment != "" {
				bm := map[string]any{}
				if name != "" {
					bm["name"] = name
				}
				if comment != "" {
					bm["comment"] = comment
				}
				body = bm
			}
			if ref != "" {
				bm, _ := body.(map[string]any)
				if bm == nil {
					bm = map[string]any{}
				}
				provision.StampRef(bm, ref)
				body = bm
			}
			// The block's range and space, for checking Infoblox's pick below.
			blockNet, space, berr := blockOf(d.restFor(r), blockPath)
			if berr != nil {
				errDetail = map[string]any{"phase": "allocate"}
				return fmt.Errorf("the block could not be read, so nothing was created: %v", berr)
			}
			result, status, werr := d.restFor(r).Write("POST", blockPath+"/nextavailablesubnet",
				body, map[string]string{"cidr": strconv.Itoa(cidrN)})
			emit(map[string]any{"step": "Network allocation result", "status": status, "result": result})
			subnet := firstRowLocal(result)

			// ALL THREE of these used to be discarded (`result, status, _`), and the
			// handler went straight on to emit done:true and audit a success. rest.Write
			// returns a nil error for an upstream 4xx/5xx — it hands back the parsed
			// error body and the status instead (rest.go:429-437) — so a refused
			// allocation reached the operator as "Provisioned — subnet " with an empty
			// address, and reached the tamper-evident log as provision-subnet with
			// subnet:<nil>. The frame above was the only trace, and the UI renders that
			// frame's `step` and never its `status` (ui/src/tabs/Provision.jsx:186).
			//
			// The address, not the id, is what makes an allocation usable: it is the
			// audit row's reconcilable field, the Result panel's text, and the input to
			// CidrToReverseZone. A 2xx carrying no address is as empty as a 400.
			// Read as a STRING rather than through PyStr, so a number or a nested object
			// under "address" cannot coerce itself into a plausible-looking success.
			//
			// The 2xx upper bound is defence, not a live control: Go's client follows
			// redirects, so a 3xx does not realistically arrive here. It is a range
			// anyway because `>= 400` alone would accept one silently. status == 0 needs
			// no arm of its own — Write returns 0 only together with a non-nil error
			// (rest.go:419-427), so the werr test fires first.
			addr, _ := subnet["address"].(string)
			addr = strings.TrimSpace(addr)
			plain := status == 200 || status == 201
			switch {
			case werr != nil || (plain && addr == "") || (!plain && rest.UnclearFailure(status)):
				errDetail = map[string]any{"phase": "allocate", "outcome": "unknown"}
				return fmt.Errorf("the network allocation got no clear answer (status %d), so a network may or may not "+
					"have been created. Check the block under Create or edit an item before trying again", status)
			case !plain:
				errDetail = map[string]any{"phase": "allocate"}
				return fmt.Errorf("the network allocation was refused%s — nothing was created",
					upstreamDetail(status, result))
			}
			// Infoblox picked inside the block's own space only. A pick that
			// clashes with anything in any space, or that cannot be checked, is
			// removed again before anything is built on it.
			warns, err := verifySubnetPick(d.restFor(r), subnet, addr, cidrN, space, blockNet)
			if err == nil && len(warns) > 0 {
				// Shared with another IP space only. When a clean /cidr exists
				// (the one the preview offered), it is made instead.
				var nsub map[string]any
				var naddr string
				var replaced bool
				nsub, naddr, replaced, err = replaceSharedPick(d.restFor(r), subnet, addr, cidrN, space, blockNet, body)
				if replaced {
					emit(map[string]any{"step": fmt.Sprintf("%s/%d is also used in another IP space, so the clean %s/%d was made instead",
						addr, cidrN, naddr, cidrN)})
					subnet = nsub
				}
				if naddr != "" {
					addr = naddr
				}
			}
			if err != nil {
				errDetail = map[string]any{"phase": "verify", "subnet": addr}
				if errors.Is(err, errPickKept) {
					detail := map[string]any{"block": block, "cidr": cidr, "subnet": addr}
					event := "provision-subnet"
					var maybe pickMaybeKept
					if errors.As(err, &maybe) {
						// Its own event, so it is never counted as a subnet created.
						event = "provision-subnet-unknown"
						detail["outcome"] = "unknown"
					}
					d.auditAppend(event, httpx.Actor(r), detail)
				}
				return err
			}

			if makeZone {
				// Everything from here on happens with a REAL subnet already carved out
				// of the customer's address block, so every failure below records the
				// provision-subnet success row FIRST — the log has to name what exists —
				// and only then returns, letting the tail write the single
				// provision-subnet-error row. Writing an error row here as well would
				// double-count one failure.
				//
				// The message names the subnet because the UI closes an error frame at
				// status "idle" and never renders the Result panel
				// (ui/src/tabs/Provision.jsx:110-118, 307): if the address is not in this
				// sentence, the operator has no way to find what was just created.
				zoneFailed := func(reason string) error {
					d.auditAppend("provision-subnet", httpx.Actor(r), map[string]any{
						"block": block, "cidr": cidr, "subnet": addr})
					errDetail = map[string]any{"phase": "reverse-zone", "subnet": addr}
					return fmt.Errorf("network %s was created, but its reverse DNS zone was not: %s", addr, reason)
				}
				zoneUnknown := func(st int) error {
					d.auditAppend("provision-subnet", httpx.Actor(r), map[string]any{
						"block": block, "cidr": cidr, "subnet": addr})
					errDetail = map[string]any{"phase": "reverse-zone", "subnet": addr, "outcome": "unknown"}
					return fmt.Errorf("network %s was created, but its reverse DNS zone got no clear answer (status %d), "+
						"so the zone may or may not exist. Check it under Create or edit an item before trying again", addr, st)
				}
				emit(map[string]any{"step": "Creating DNS zone…"})
				zc := cidrN
				if c, ok := parseIntStr(provision.PyStr(subnet["cidr"])); ok {
					zc = c
				}
				fqdn, ferr := provision.CidrToReverseZone(addr, zc)
				if ferr != nil {
					// Previously a bare `return ferr`, which took the tail's error path
					// with no provision-subnet row at all — the subnet existed and the log
					// said nothing about it.
					return zoneFailed(ferr.Error())
				}
				zoneBody := map[string]any{"fqdn": fqdn}
				provision.StampRef(zoneBody, ref)
				zresult, zstatus, zerr := d.restFor(r).Write("POST", "/api/ddi/v1/dns/auth_zone",
					zoneBody, nil)
				emit(map[string]any{"step": "Zone creation result", "status": zstatus, "result": zresult})
				// A reply with no zone in it says nothing about whether one was made.
				zreply, zIsMap := zresult.(map[string]any)
				zval, zHasResult := zreply["result"]
				plainZone := zstatus == 204 || ((zstatus == 200 || zstatus == 201) && zIsMap && (!zHasResult || zval != nil))
				switch {
				case zerr != nil || (!plainZone && rest.UnclearFailure(zstatus)):
					return zoneUnknown(zstatus)
				case zstatus < 200 || zstatus > 299:
					return zoneFailed(fmt.Sprintf("it was refused%s", upstreamDetail(zstatus, zresult)))
				}
			}
			emit(map[string]any{"done": true, "subnet": map[string]any{
				"id": subnet["id"], "address": subnet["address"], "cidr": subnet["cidr"]}})
			d.auditAppend("provision-subnet", httpx.Actor(r), map[string]any{
				"block": block, "cidr": cidr, "subnet": subnet["address"]})
			return nil
		}()
		if err != nil {
			// There is deliberately NO !dry gate here, unlike every sibling error arm
			// in this file. A dry run cannot reach this line: the `if dry` branch above
			// emits its preview and returns nil before the first statement that can
			// produce an error (the cidr parse), so `dry` is always false here. The
			// gate that used to sit here read as an active control over a preview and
			// was not one — no test could make it fire, in either direction.
			detail := map[string]any{"block": block, "error": err.Error()}
			for k, v := range errDetail {
				detail[k] = v
			}
			d.auditAppend("provision-subnet-error", httpx.Actor(r), detail)
			emit(map[string]any{"error": err.Error()})
		}
	})
}

// blockOf reads a block's range and IP space.
func blockOf(c *rest.Client, blockPath string) (netip.Prefix, string, error) {
	_, body, err := c.GetPageStrict(blockPath, map[string]string{"_fields": "address,cidr,space"})
	if err != nil {
		return netip.Prefix{}, "", err
	}
	res, _ := body["result"].(map[string]any)
	block, ok := prefixOf(res)
	space, _ := res["space"].(string)
	if !ok || space == "" {
		return netip.Prefix{}, "", fmt.Errorf("the block has no readable address or IP space")
	}
	return block, space, nil
}

// errPickKept marks a verify failure that left the subnet on the network
// (its removal failed), so the caller records that it exists.
var errPickKept = errors.New("the network is still there")

// pickMaybeKept is handled like errPickKept, but its message does not say the
// subnet is still there, because the delete got no clear answer.
type pickMaybeKept string

func (e pickMaybeKept) Error() string        { return string(e) }
func (e pickMaybeKept) Is(target error) bool { return target == errPickKept }

// verifySubnetPick checks the subnet Infoblox just made against a fresh read
// of everything around it. A clash, or a check that cannot run, removes it.
// warns is what overlaps it only in another IP space (not a clash).
func verifySubnetPick(c *rest.Client, subnet map[string]any, addr string, cidrN int, space string, block netip.Prefix) (warns []freecheck.Warning, err error) {
	if n, ok := parseIntStr(provision.PyStr(subnet["cidr"])); ok {
		cidrN = n
	}
	made, perr := netip.ParsePrefix(fmt.Sprintf("%s/%d", addr, cidrN))
	id := provision.PyStr(subnet["id"])
	var reason string
	if perr != nil {
		reason = "its address cannot be checked"
	} else if snap, err := freecheck.AroundPrefix(c, freecheck.All, made); err != nil {
		reason = "what is already in use could not be read (" + freecheck.Public(err) + ")"
	} else if res := snap.Without(id).CheckPrefix(space, made, block); !res.Free {
		reason = res.Reason
	} else {
		return res.Warnings, nil
	}
	path, oerr := edit.ObjectPath("ipam/subnet", id)
	if oerr == nil {
		_, st, _ := c.Write("DELETE", path, nil, nil)
		if st == 200 || st == 204 || st == 404 {
			return nil, fmt.Errorf("Infoblox picked %s/%d, but %s, so it was removed. Preview again", addr, cidrN, reason)
		}
		if rest.UnclearFailure(st) {
			return nil, pickMaybeKept(fmt.Sprintf("Infoblox picked %s/%d, but %s, and it may or may not have been removed. Check it under Create or edit an item",
				addr, cidrN, reason))
		}
	}
	return nil, fmt.Errorf("Infoblox picked %s/%d, but %s, and it could not be removed: remove it under Create or edit an item (%w)",
		addr, cidrN, reason, errPickKept)
}

// replaceSharedPick swaps the subnet Infoblox just made at addr, which another
// IP space also uses, for the lowest clean /cidrN in block, when one exists:
// what the clean-first preview offered. Infoblox would pick the same shared one
// again, so the shared pick is removed and the clean one is created by its
// address, with the name and comment in extra, then checked like any pick.
//
// replaced is false with a nil error when nothing changed (no clean one, it
// could not be looked for, or the shared pick could not be removed): the
// shared pick then stands, warned. naddr is set once the clean one may exist,
// so a failure after it names the right subnet; an error wrapping
// errPickKept means it may still be there.
func replaceSharedPick(c *rest.Client, subnet map[string]any, addr string, cidrN int, space string, block netip.Prefix, extra any) (nsub map[string]any, naddr string, replaced bool, err error) {
	if n, ok := parseIntStr(provision.PyStr(subnet["cidr"])); ok {
		cidrN = n
	}
	made, perr := netip.ParsePrefix(fmt.Sprintf("%s/%d", addr, cidrN))
	if perr != nil {
		return nil, "", false, nil
	}
	clean, w, _, _, ok, ferr := freecheck.NextFreePrefixIn(c, false, space, block, cidrN)
	if ferr != nil || !ok || len(w) > 0 || clean == made {
		return nil, "", false, nil
	}
	path, oerr := edit.ObjectPath("ipam/subnet", provision.PyStr(subnet["id"]))
	if oerr != nil {
		return nil, "", false, nil
	}
	if _, st, _ := c.Write("DELETE", path, nil, nil); st != 200 && st != 204 && st != 404 {
		if rest.UnclearFailure(st) {
			return nil, "", false, pickMaybeKept(fmt.Sprintf("Infoblox picked %s, which another IP space also uses, "+
				"and it may or may not have been removed (status %d). The clean %s was not made. Check it under Create or edit an item",
				made, st, clean))
		}
		return nil, "", false, nil
	}
	create := map[string]any{"address": clean.Addr().String(), "cidr": clean.Bits(), "space": space}
	if m, ok := extra.(map[string]any); ok {
		for k, v := range m {
			create[k] = v
		}
	}
	result, status, werr := c.Write("POST", "/api/ddi/v1/ipam/subnet", create, nil)
	if res, ok := result.(map[string]any); ok {
		nsub, _ = res["result"].(map[string]any)
	}
	if rest.NoClearAnswer(status) || (status >= 200 && status <= 299 && (status > 201 || provision.PyStr(nsub["id"]) == "")) {
		// The create may have been applied: its answer was lost or names no
		// subnet. It is not looked for or removed blind.
		return nil, clean.Addr().String(), false, pickMaybeKept(fmt.Sprintf("Infoblox picked %s, which another IP space also uses, so it was removed. "+
			"No clear answer to create the clean network %s (status %d). It may have been created, or it may not. "+
			"Check it under Create or edit an item before trying again", made, clean, status))
	}
	if werr != nil || status < 200 || status > 299 {
		return nil, "", false, fmt.Errorf("Infoblox picked %s, which another IP space also uses, so it was removed; "+
			"creating the clean %s instead failed%s. Nothing was created; preview again", made, clean, upstreamDetail(status, result))
	}
	naddr = clean.Addr().String()
	nsub["address"], nsub["cidr"] = naddr, clean.Bits()
	if _, verr := verifySubnetPick(c, nsub, naddr, clean.Bits(), space, block); verr != nil {
		return nil, naddr, false, verr
	}
	return nsub, naddr, true, nil
}

// upstreamDetail turns a rest.Write failure into the tail of one sentence:
// " (HTTP 400): no available subnet of that size in this block", or just
// " (HTTP 502)" when the body carries nothing sayable.
//
// It exists so no code path formats a raw upstream body with %v. That body is a
// decoded any — a map printed with %v lands in the operator's error banner AND in
// the signed audit log as Go map syntax, which is neither readable nor stable.
// Only the shapes actually seen from this API are unwrapped; anything else is
// dropped rather than guessed at, because a wrong guess would put the wrong
// sentence in a record that cannot be amended.
func upstreamDetail(status int, body any) string {
	head := fmt.Sprintf(" (HTTP %d)", status)
	if msg := upstreamMessage(body); msg != "" {
		return head + ": " + msg
	}
	return head
}

func upstreamMessage(body any) string {
	switch b := body.(type) {
	case string:
		return strings.TrimSpace(b)
	case map[string]any:
		switch e := b["error"].(type) {
		case string:
			return strings.TrimSpace(e)
		case []any:
			// {"error":[{"message":"..."}]} — the BloxOne CSP shape.
			var msgs []string
			for _, item := range e {
				if m, ok := item.(map[string]any); ok {
					if s := strings.TrimSpace(provision.PyStr(m["message"])); s != "" {
						msgs = append(msgs, s)
					}
				}
			}
			return strings.Join(msgs, "; ")
		}
		if s, ok := b["message"].(string); ok {
			return strings.TrimSpace(s)
		}
	}
	return ""
}

// --- GET /api/provision/site/stream (server.py:5503) -------------------------

func (d *Deps) provisionSiteStream(w http.ResponseWriter, r *http.Request) {
	qp := queryM(r)
	d.stream(w, r, "operator", func(emit sse.Emit) {
		name := strings.TrimSpace(provision.PyStr(qp["template"]))
		if name == "" {
			emit(map[string]any{"error": "template is required"})
			return
		}
		template, err := d.prov(r).LoadTemplate(name)
		if err != nil {
			emit(map[string]any{"error": err.Error()})
			return
		}
		// The same check /api/templates/validate runs, before anything is created.
		// Without it this stream went straight to TemplateToSiteConfig, which only
		// requires the five mandatory values and an integer subnet_size — so an
		// out-of-range CIDR, a duplicate subnet name, a DHCP offset outside 1-254
		// or a host naming a subnet that does not exist all passed through, and a
		// template the UI had already labelled "(invalid)" could allocate real
		// subnets and zones and then fail part way through.
		//
		// Previews are refused too: the file is broken either way, and walking a
		// plan that can never be built is a worse answer than saying so.
		if v := provision.ValidateTemplate(template, name); v["valid"] != true {
			errs, _ := v["errors"].([]provision.M)
			emit(map[string]any{"error": invalidTemplateMessage(name, errs)})
			return
		}
		cfg, err := provision.TemplateToSiteConfig(template, qp)
		if err != nil {
			emit(map[string]any{"error": err.Error()})
			return
		}
		if d.refuseStream(r, qp, cfg.DryRun, "made", emit) {
			return
		}
		if !cfg.DryRun {
			kept, end, ok := d.startRegional(r, &regionalJob{Kind: "make", Site: cfg.Site, Space: ipSpaceName(qp["ip_space"])}, emit)
			if !ok {
				return
			}
			defer end()
			emit = kept
		}
		// Read first, so a switch during the check is refused later.
		account, _ := d.requestIdentity(r)
		emit(map[string]any{"step": fmt.Sprintf("Building site: %s", cfg.Site)})
		result, err := d.prov(r).NewSiteProvisioner(cfg, emitter(emit)).Provision()
		if err != nil {
			// Provision's failure value carries the rollback report
			// ({outcome, attempted, deleted, residual}) and nothing else. Both the
			// operator's error frame and the permanent audit record get the SAME
			// complete report: the stream already says "N object(s) could not be
			// deleted" in prose, and the diagnosis' whole point is that a count is
			// not enough to go clean up with.
			//
			// Copied through AS-IS. The report is already the only shape
			// canonicalJSON accepts (map[string]any, int counts, []any residual);
			// rebuilding it as []M / []map[string]any / a struct hits encode's
			// default branch, and auditAppend only LOGS that error — the HTTP
			// response would still succeed with nothing recorded.
			//
			// Presence check, never length: the report is unconditional on the
			// failure path, and an "outcome":"complete" report with an empty
			// residual is a load-bearing record ("rollback ran and deleted
			// everything") that a len() guard would erase into silence.
			//
			// UNREACHABLE `else` TODAY, stated so nobody reads this as a live
			// control: SiteProvisioner.Provision has exactly one failure return and
			// it always carries the key (provision/site.go:820), so `ok` is always
			// true here. It is kept because the alternative is unconditional
			// assignment, which would write "rollback": null the day the callee
			// stops setting it — a fabricated report is worse than an absent one.
			detail := map[string]any{"template": name, "error": err.Error()}
			frame := map[string]any{"error": err.Error()}
			if rb, ok := result["rollback"]; ok {
				detail["rollback"] = rb
				frame["rollback"] = rb
			}
			if !cfg.DryRun {
				d.auditAppend("provision-site-error", httpx.Actor(r), detail)
			}
			if !provision.IsError(err) {
				d.logExc("/api/provision/site/stream", err)
			}
			emit(frame)
			return
		}
		frame := map[string]any{"done": true, "result": result}
		if cfg.DryRun {
			frame["account"] = account
		}
		emit(frame)
		if !cfg.DryRun {
			d.auditAppend("provision-site", httpx.Actor(r),
				map[string]any{"template": name, "site": cfg.Site})
		}
	})
}

// --- GET /api/provision/seed-demo/stream (server.py:5545) --------------------

const regionalGoing = "Regional sites are already being made or deleted, so nothing was started. Wait for that to finish, then press Preview again."

func (d *Deps) provisionSeedDemoStream(w http.ResponseWriter, r *http.Request) {
	qp := queryM(r)
	dry := provision.TruthyDry(qp["dry"])
	regions := parseRegions(provision.PyStr(qp["regions"]))
	override := ipSpaceOverride(qp)

	d.stream(w, r, "operator", func(emit sse.Emit) {
		if d.refuseStream(r, qp, dry, "made", emit) {
			return
		}
		if !dry {
			kept, end, ok := d.startRegional(r, &regionalJob{Kind: "make", Regions: regions, Space: ipSpaceName(override)}, emit)
			if !ok {
				return
			}
			defer end()
			emit = kept
		}
		run := d.newSeedRun(r, emit, dry)

		// A bool would fold "cannot be read" into "not there",
		// and those two need opposite advice — re-pulling the image fixes an absent
		// directory and does nothing for a permission bit. #134
		if unavailable := d.prov(r).TemplatesUnavailable(); unavailable != "" {
			emit(map[string]any{"error": unavailable})
			emit(terminalFrame(run.summary))
			return
		}

		if wantsRegionalBlocks(regions) {
			const blocksTemplate = "blocks/regional_address_blocks.yaml"
			emit(map[string]any{"step": "Seeding blocks…"})
			if bt, err := d.prov(r).LoadTemplate(blocksTemplate); err != nil {
				run.fail(blocksTemplate, err)
			} else {
				run.seedBlocks(blocksTemplate, bt, provision.M{"dry": run.dryParam, "ip_space": override, "change_ref": ctxRef(r)})
			}
		}
		for _, cloud := range seedClouds(regions) {
			label := cloudBlocksTemplate + " (" + cloud + ")"
			emit(map[string]any{"step": "Seeding " + cloudRegion[cloud] + " block…"})
			if bt, err := d.prov(r).LoadTemplate(cloudBlocksTemplate); err != nil {
				run.fail(label, err)
			} else {
				run.seedBlocks(label, cloudBlocksFor(bt, cloud),
					provision.M{"dry": run.dryParam, "ip_space": override, "name": cloudBlocksName(cloud), "change_ref": ctxRef(r)})
			}
		}

		run.sites(regions,
			"region %s could not be read, so its site templates were never found — no sites were created for it",
			func(rel string, template provision.M, forward provision.Emitter) {
				cfg, err := provision.TemplateToSiteConfig(template,
					provision.M{"dry": run.dryParam, "if_not_exists": true, "ip_space": override, "change_ref": ctxRef(r)})
				if err != nil {
					run.fail(rel, err)
					return
				}
				result, err := d.prov(r).NewSiteProvisioner(cfg, forward).Provision()
				if err != nil {
					summaryAppend(run.summary, "failed", rel)
					// Same copy-through as the single-site stream: the report as-is,
					// selected by presence (never length), into both the frame and a
					// per-template audit entry — and, like there, the presence check
					// cannot currently be false: provision/site.go:820 is Provision's
					// only failure return and it always carries the key. Kept, not
					// deleted, for the same reason: unconditional assignment would
					// fabricate a "rollback": null the day the callee stopped setting
					// it. Stated here so it is not mistaken for a live control.
					//
					// This audit entry is NEW: until now a seed-demo run that
					// stranded objects left no per-template record at all, only the
					// aggregate "provision-seed-demo" entry with its succeeded/
					// failed/skipped COUNTS (emitted below, and still emitted — these
					// are additive to it, not a duplicate of it). A count cannot name
					// the orphans.
					//
					// Deliberately scoped to THIS branch. The LoadTemplate and
					// TemplateToSiteConfig failures above fail before a single
					// upstream object is created, so there is no orphan to record and
					// nothing was done to the tenant — they stay exactly as they are.
					detail := map[string]any{"template": rel, "error": err.Error()}
					frame := map[string]any{"template": rel, "error": err.Error()}
					if rb, ok := result["rollback"]; ok {
						detail["rollback"] = rb
						frame["rollback"] = rb
					}
					if !dry {
						d.auditAppend("provision-site-error", httpx.Actor(r), detail)
					}
					emit(frame)
					return
				}
				run.saw(result)
				if b, _ := result["skipped"].(bool); b {
					run.done(rel, "skipped")
				} else {
					run.done(rel, "succeeded")
				}
			})

		run.finish("provision-seed-demo", regions)
	})
}

// --- GET /api/teardown/site/stream (server.py:5617) --------------------------

func (d *Deps) teardownSiteStream(w http.ResponseWriter, r *http.Request) {
	qp := queryM(r)
	d.stream(w, r, "admin", func(emit sse.Emit) {
		name := strings.TrimSpace(provision.PyStr(qp["template"]))
		if name == "" {
			emit(map[string]any{"error": "template is required"})
			return
		}
		template, err := d.prov(r).LoadTemplate(name)
		if err != nil {
			emit(map[string]any{"error": err.Error()})
			return
		}
		cfg, err := provision.TemplateToDecommissionConfig(template, qp)
		if err != nil {
			emit(map[string]any{"error": err.Error()})
			return
		}
		if !cfg.DryRun && provision.PyStr(qp["confirm"]) != cfg.Site {
			emit(map[string]any{"error": "confirmation required"})
			return
		}
		if d.refuseStream(r, qp, cfg.DryRun, "removed", emit) {
			return
		}
		if !cfg.DryRun {
			kept, end, ok := d.startRegional(r, &regionalJob{Kind: "remove", Site: cfg.Site, Space: ipSpaceName(qp["ip_space"])}, emit)
			if !ok {
				return
			}
			defer end()
			emit = kept
		}
		// Read first, so a switch during the check is refused later.
		account, _ := d.requestIdentity(r)
		emit(map[string]any{"step": fmt.Sprintf("Decommissioning site: %s", cfg.Site)})
		dec := d.prov(r).NewSiteDecommissioner(cfg, emitter(emit))
		result, err := dec.Decommission()
		if err != nil {
			if !cfg.DryRun {
				d.auditAppend("teardown-site-error", httpx.Actor(r),
					withUnconfirmed(map[string]any{"template": name, "error": err.Error()}, dec.Unconfirmed()))
			}
			if !provision.IsError(err) {
				d.logExc("/api/teardown/site/stream", err)
			}
			emit(map[string]any{"error": err.Error()})
			return
		}
		frame := map[string]any{"done": true, "result": result}
		if cfg.DryRun {
			frame["account"] = account
		}
		emit(frame)
		if !cfg.DryRun {
			d.auditAppend("teardown-site", httpx.Actor(r),
				withUnconfirmed(map[string]any{"template": name, "site": cfg.Site}, result["unconfirmed"]))
		}
	})
}

// --- GET /api/teardown/seed-demo/stream (server.py:5663) ---------------------

const demoPreviewZoneNote = "This preview checks one site at a time. A reverse DNS zone that only demo sites share shows as kept here, " +
	"and the real run deletes it with the last site that uses it."

func (d *Deps) teardownSeedDemoStream(w http.ResponseWriter, r *http.Request) {
	qp := queryM(r)
	dry := provision.TruthyDry(qp["dry"])
	regions := parseRegions(provision.PyStr(qp["regions"]))
	override := ipSpaceOverride(qp)
	confirm := provision.PyStr(qp["confirm"])

	d.stream(w, r, "admin", func(emit sse.Emit) {
		if !dry && confirm != "DELETE" {
			emit(map[string]any{"error": "confirmation required"})
			return
		}
		if d.refuseStream(r, qp, dry, "removed", emit) {
			return
		}
		if !dry {
			kept, end, ok := d.startRegional(r, &regionalJob{Kind: "remove", Regions: regions, Space: ipSpaceName(override)}, emit)
			if !ok {
				return
			}
			defer end()
			emit = kept
		}
		run := d.newSeedRun(r, emit, dry)
		if dry {
			// Each site is previewed with every other demo site still standing, so a
			// zone two of them share is reported as kept by both. In the real run
			// the last one finds it unused and deletes it.
			emit(map[string]any{"step": demoPreviewZoneNote})
		}

		run.sites(regions,
			"region %s could not be read, so its site templates were never found — none of its sites were torn down, so any that exist are still there",
			func(rel string, template provision.M, forward provision.Emitter) {
				cfg, err := provision.TemplateToDecommissionConfig(template,
					provision.M{"dry": run.dryParam, "ip_space": override})
				if err != nil {
					run.fail(rel, err)
					return
				}
				dec := d.prov(r).NewSiteDecommissioner(cfg, forward)
				if _, err := dec.Decommission(); err != nil {
					// Decommission deletes DNS zones, DHCP ranges, subnets and hosts
					// FAIL-FORWARD — there is no rollback, so this arm is reached with
					// part of a real site already destroyed, and the loop then moves on
					// to the next template. Until now the only record of the whole run
					// was the aggregate teardown-seed-demo entry below, carrying
					// succeeded/failed/skipped COUNTS: "failed: 1" out of three
					// templates cannot say WHICH region's estate is now half gone.
					//
					// This entry is the exact match of teardownSiteStream's
					// teardown-site-error (same event, same {template, error} detail) —
					// the single-site route has always written it on this same path.
					// It is additive to the aggregate, which stays as it is.
					//
					// Template and error are ALL that is available here. Decommission
					// returns (nil, err) on every failure path: the "what was already
					// deleted" inventory it builds goes only to the operator's stream
					// (emitIncomplete, decommission.go), never to the caller. Recording
					// a residual list here would mean inventing one.
					//
					// Scoped to this branch only, like the seed-demo provision twin: the
					// LoadTemplate and TemplateToDecommissionConfig arms above fail
					// before the first DELETE, so nothing was destroyed to report.
					if !dry {
						d.auditAppend("teardown-site-error", httpx.Actor(r),
							withUnconfirmed(map[string]any{"template": rel, "error": err.Error()}, dec.Unconfirmed()))
					}
					run.unconfirmed = append(run.unconfirmed, dec.Unconfirmed()...)
					run.fail(rel, err)
					return
				}
				run.tornDown(rel, dec.Unconfirmed())
			})

		for _, cloud := range seedClouds(regions) {
			label := cloudBlocksTemplate + " (" + cloud + ")"
			emit(map[string]any{"step": "Decommissioning " + cloudRegion[cloud] + " address block…"})
			if bt, err := d.prov(r).LoadTemplate(cloudBlocksTemplate); err != nil {
				run.fail(label, err)
			} else {
				run.teardownBlocks(label, cloudBlocksName(cloud), bt, override)
			}
		}
		if wantsRegionalBlocks(regions) {
			const blocksTemplate = "blocks/regional_address_blocks.yaml"
			emit(map[string]any{"step": "Decommissioning regional address-block pool…"})
			if bt, err := d.prov(r).LoadTemplate(blocksTemplate); err != nil {
				run.fail(blocksTemplate, err)
			} else {
				run.teardownBlocks(blocksTemplate, bstr(bt, "name"), bt, override)
			}
		}

		// A destructive bulk teardown, so a dropped aggregate entry here is the
		// worse of the two (see seedRun.finish).
		run.finish("teardown-seed-demo", regions)
	})
}

// The demo seed's cloud choices: the region key the UI sends, and the region
// the cloud's block and site templates carry (cloud_address_blocks.yaml,
// go/templates/<key>/). Only ticked clouds get a block.
const cloudBlocksTemplate = "blocks/cloud_address_blocks.yaml"

var cloudRegion = map[string]string{"aws": "AWS", "azure": "Azure", "gcp": "Google Cloud"}

// seedClouds is the clouds among regions, in the order they were asked for.
func seedClouds(regions []string) []string {
	var out []string
	for _, r := range regions {
		if _, ok := cloudRegion[r]; ok {
			out = append(out, r)
		}
	}
	return out
}

// wantsRegionalBlocks is false only when every ticked choice is a cloud: a
// cloud-only run did not make the regional pool, so it neither seeds nor
// removes it. Any other mix behaves as it did before the clouds existed.
func wantsRegionalBlocks(regions []string) bool {
	return len(seedClouds(regions)) < len(regions)
}

// cloudBlocksName is the Template tag one cloud's blocks are made and found
// under, so tearing down one cloud never finds another cloud's block.
func cloudBlocksName(cloud string) string {
	return "cloud_address_blocks_" + cloud
}

// cloudBlocksFor is the cloud blocks template cut down to one cloud's blocks.
func cloudBlocksFor(bt provision.M, cloud string) provision.M {
	out := provision.M{}
	for k, v := range bt {
		out[k] = v
	}
	var kept []any
	list, _ := bt["address_blocks"].([]any)
	for _, b := range list {
		if m, ok := b.(map[string]any); ok && provision.PyStr(m["region"]) == cloudRegion[cloud] {
			kept = append(kept, b)
		}
	}
	out["address_blocks"] = kept
	return out
}

// seedBlocks provisions one blocks template and tallies it under label.
func (s *seedRun) seedBlocks(label string, bt, params provision.M) {
	bcfg, err := provision.TemplateToBlockConfig(bt, params)
	if err != nil {
		s.fail(label, err)
		return
	}
	bres, err := s.d.prov(s.r).NewBlockProvisioner(bcfg, emitter(s.emit)).Provision(true)
	if err != nil {
		// Every provisioning error here is a *provision.Error (IsError is
		// almost always true), so the old "only tally when !IsError" branch
		// left this failure permanently invisible to the summary — the same
		// "0 succeeded reads as done" bug this fix targets. Tally it.
		s.fail(label, err)
		return
	}
	s.saw(bres)
	s.done(label, "succeeded")
}

// teardownBlocks removes the blocks tagged Template=name and tallies it under
// label. The IP space is the override, else the template's, else default.
func (s *seedRun) teardownBlocks(label, name string, bt provision.M, override any) {
	blockIPSpace := override
	if blockIPSpace == nil || provision.PyStr(blockIPSpace) == "" {
		if v := bstr(bt, "ip_space"); v != "" {
			blockIPSpace = v
		} else {
			blockIPSpace = "default"
		}
	}
	dec := s.d.prov(s.r).NewBlockDecommissioner(name, provision.PyStr(blockIPSpace), s.dry, emitter(s.emit))
	if _, err := dec.Decommission(); err != nil {
		s.unconfirmed = append(s.unconfirmed, dec.Unconfirmed()...)
		s.fail(label, err)
		return
	}
	s.tornDown(label, dec.Unconfirmed())
}

// seedRun is the state the seed-demo provision and teardown streams share: one
// run over the regional block pool and every site template of the chosen
// regions, tallied into a succeeded/failed/skipped summary.
type seedRun struct {
	d        *Deps
	r        *http.Request
	emit     sse.Emit
	dry      bool
	dryParam string
	summary  map[string]any
	// checked and picks are what every block and site read saw, for the final
	// frame. checked stays nil until something was read.
	checked map[string]any
	picks   []any
	// unconfirmed is every delete Infoblox accepted without saying it finished.
	unconfirmed []any
	// account is the one a preview was made for, read before its first check.
	account string
}

// saw adds one block or site result's checked counts and skipped picks to the
// run's. Counts are added up across reads, so a network two reads both saw is
// counted twice; spaces and age take the largest, read_at the oldest.
func (s *seedRun) saw(result map[string]any) {
	c, ok := result["checked"].(map[string]any)
	if ok {
		if s.checked == nil {
			s.checked = map[string]any{"spaces": 0, "networks": 0, "ranges": 0, "reservations": 0, "hosts": 0}
		}
		for _, k := range []string{"networks", "ranges", "reservations", "hosts"} {
			s.checked[k] = s.checked[k].(int) + countOf(c[k])
		}
		if n := countOf(c["spaces"]); n > s.checked["spaces"].(int) {
			s.checked["spaces"] = n
		}
		if a, has := c["age_seconds"]; has {
			if old, had := s.checked["age_seconds"]; !had || countOf(a) > countOf(old) {
				s.checked["age_seconds"] = countOf(a)
				s.checked["read_at"] = c["read_at"]
			}
		}
	}
	if p, ok := result["skipped_picks"].([]any); ok {
		s.picks = append(s.picks, p...)
	}
}

func countOf(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case float64:
		return int(n)
	}
	return 0
}

func (d *Deps) newSeedRun(r *http.Request, emit sse.Emit, dry bool) *seedRun {
	dryParam := "0"
	if dry {
		dryParam = "1"
	}
	account := ""
	if dry {
		account, _ = d.requestIdentity(r)
	}
	return &seedRun{d: d, r: r, emit: emit, dry: dry, dryParam: dryParam, account: account,
		summary: map[string]any{"succeeded": []any{}, "failed": []any{}, "skipped": []any{}}}
}

// fail tallies tpl as failed and tells the operator why.
func (s *seedRun) fail(tpl string, err error) {
	summaryAppend(s.summary, "failed", tpl)
	s.emit(map[string]any{"template": tpl, "error": err.Error()})
}

// done tallies tpl under phase ("succeeded" or "skipped") and says so.
func (s *seedRun) done(tpl, phase string) {
	summaryAppend(s.summary, phase, tpl)
	s.emit(map[string]any{"template": tpl, "phase": phase,
		"step": fmt.Sprintf("[%s] %s", tpl, phase)})
}

// tornDown tallies a finished teardown. One with unconfirmed deletes is not
// called succeeded, and not failed either: its result is not known.
func (s *seedRun) tornDown(tpl string, unconfirmed []any) {
	if len(unconfirmed) == 0 {
		s.done(tpl, "succeeded")
		return
	}
	s.unconfirmed = append(s.unconfirmed, unconfirmed...)
	summaryAppend(s.summary, "unconfirmed", tpl)
	s.emit(map[string]any{"template": tpl, "phase": "unconfirmed", "step": fmt.Sprintf(
		"[%s] result unknown: %d item(s) may or may not have been deleted. Check them under Create or edit an item.", tpl, len(unconfirmed))})
}

// sites runs step once per site template of regions. A template that will not
// load is failed here; step gets the rest, with an emitter that prefixes each
// progress line with the template's path, and reports through fail and done.
// unreadableFmt is the message for a region whose templates could not be
// listed, with %s for the region.
func (s *seedRun) sites(regions []string, unreadableFmt string,
	step func(rel string, template provision.M, forward provision.Emitter)) {
	sitePaths, unreadable := s.d.prov(s.r).SiteTemplateRelPaths(regions)
	// A REGION NOBODY COULD READ IS A FAILURE, NOT AN EMPTY REGION. This used
	// to be discarded, so a seed run over an unreadable region provisioned zero
	// sites for it and still streamed a summary saying everything succeeded. #134
	for _, region := range unreadable {
		summaryAppend(s.summary, "failed", region)
		s.emit(map[string]any{"template": region, "error": fmt.Sprintf(unreadableFmt, region)})
	}
	for _, rel := range sitePaths {
		template, err := s.d.prov(s.r).LoadTemplate(rel)
		if err != nil {
			s.fail(rel, err)
			continue
		}
		forward := func(obj map[string]any) {
			if st, ok := obj["step"]; ok {
				s.emit(map[string]any{"step": fmt.Sprintf("[%s] %s", rel, provision.PyStr(st))})
			} else {
				s.emit(obj)
			}
		}
		step(rel, template, forward)
	}
}

// finish sends the terminal frame and, on a real run, the aggregate audit entry.
func (s *seedRun) finish(event string, regions []string) {
	frame := terminalFrame(s.summary)
	if s.checked != nil {
		frame["checked"] = s.checked
		picks := s.picks
		if picks == nil {
			picks = []any{}
		}
		frame["skipped_picks"] = picks
	}
	if s.dry {
		frame["account"] = s.account
	}
	s.emit(frame)
	if !s.dry {
		// regions is a []string, which canonicalJSON's closed type switch does NOT
		// accept — and auditAppend only LOGS that rejection, so passing it raw
		// once made this whole entry vanish while the request still returned 200.
		// It is safe here because audit.Log.Append widens every detail value
		// first (audit/widen.go); do not add a local conversion back.
		s.d.auditAppend(event, httpx.Actor(s.r), withUnconfirmed(map[string]any{
			"regions":   regions,
			"succeeded": lenOf(s.summary, "succeeded"),
			"failed":    lenOf(s.summary, "failed"),
			"skipped":   lenOf(s.summary, "skipped")}, s.unconfirmed))
	}
}

// --- POST /api/templates/validate (server.py:6174) ---------------------------

func (d *Deps) templatesValidate(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer d.recoverEdit(w, r, "/api/templates/validate")
	name := bstr(b, "name")
	template, err := d.prov(r).LoadTemplate(name)
	if err != nil {
		if provision.IsError(err) {
			d.json(w, r, 200, map[string]any{"valid": false, "type": "unknown",
				"errors": []any{map[string]any{"field": "template", "message": err.Error()}}, "warnings": []any{}})
			return
		}
		d.logExc("/api/templates/validate", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	v := provision.ValidateTemplate(template, name)
	d.json(w, r, 200, map[string]any{"valid": v["valid"], "type": v["type"],
		"errors": v["errors"], "warnings": v["warnings"]})
}

// --- POST /api/provision/block (server.py:6186) ------------------------------

func (d *Deps) provisionBlock(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/provision/block")
	name := bstr(b, "template")
	if name == "" {
		d.json(w, r, 400, map[string]any{"error": "template is required"})
		return
	}
	template, err := d.prov(r).LoadTemplate(name)
	if err != nil {
		d.provErr(w, r, "/api/provision/block", err)
		return
	}
	cfg, err := provision.TemplateToBlockConfig(template, provision.M{"ip_space": b["ip_space"], "dry": b["dry"], "change_ref": b["change_ref"]})
	if err != nil {
		d.provErr(w, r, "/api/provision/block", err)
		return
	}
	result, err := d.prov(r).NewBlockProvisioner(cfg, noopEmit).Provision(false)
	if err != nil {
		// provErr's IsError split is INLINED for this one route, because provErr
		// writes the 400 body itself and this body must gain the rollback report.
		// provErr stays byte-identical and every other caller (including the two
		// branches above, which fail before any block is created and so have no
		// orphan to report) keeps using it.
		//
		// Report copied as-is and selected by presence, never length — see the
		// long note in provisionSiteStream for why both of those matter.
		detail := map[string]any{"template": name, "error": err.Error()}
		body := map[string]any{"error": err.Error()}
		if rb, ok := result["rollback"]; ok {
			detail["rollback"] = rb
			body["rollback"] = rb
		}
		if !cfg.DryRun {
			d.auditAppend("provision-block-error", httpx.Actor(r), detail)
		}
		if provision.IsError(err) {
			d.json(w, r, 400, body)
			return
		}
		d.logExc("/api/provision/block", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	d.json(w, r, 200, map[string]any{"blocks_created": result["blocks_created"]})
	if b2, _ := result["dry_run"].(bool); !b2 {
		created, _ := result["blocks_created"].([]any)
		d.auditAppend("provision-block", httpx.Actor(r),
			map[string]any{"template": name, "blocks_created": len(created)})
	}
}

// --- POST /api/teardown/block (server.py:6208) -------------------------------

func (d *Deps) teardownBlock(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "admin") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "admin required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/teardown/block")
	name := bstr(b, "template")
	if name == "" {
		d.json(w, r, 400, map[string]any{"error": "template is required"})
		return
	}
	template, err := d.prov(r).LoadTemplate(name)
	if err != nil {
		d.provErr(w, r, "/api/teardown/block", err)
		return
	}
	ipSpace := bstr(b, "ip_space")
	if ipSpace == "" {
		ipSpace = bstr(template, "ip_space")
	}
	if ipSpace == "" {
		ipSpace = "default"
	}
	dry := provision.TruthyDry(b["dry"])
	blockName := bstr(template, "name")
	if blockName == "" {
		blockName = name
	}
	if !dry && provision.PyStr(b["confirm"]) != name {
		d.json(w, r, 400, map[string]any{"error": "confirmation required"})
		return
	}
	result, err := d.prov(r).NewBlockDecommissioner(blockName, ipSpace, dry, noopEmit).Decommission()
	if err != nil {
		// Decommission deletes blocks one at a time and can fail PART WAY THROUGH,
		// so this arm is reached with address blocks already gone from the tenant.
		// Returning through provErr skipped the teardown-block entry below and had
		// no error sibling, making a partial destructive teardown the one outcome
		// the log never mentioned. teardownSiteStream already writes exactly this
		// entry on exactly this path (teardown-site-error); this is its match.
		//
		// provErr's IsError split is INLINED for this route, the same way and for
		// the same reason as provisionBlock: provErr writes the 400 body itself,
		// and this body must gain the incomplete report. This route passes
		// noopEmit, so the returned map is the ONLY channel by which the operator
		// can learn which blocks are already gone — an emit-only fix would reach
		// nobody here.
		//
		// Report copied as-is and selected by PRESENCE, never length: an empty
		// blocks_deleted is a load-bearing record ("the very first delete was
		// refused, nothing went"), and `result["incomplete"]` is absent — not
		// empty — on the failure paths above the delete loop, where nothing was
		// deleted at all.
		//
		// One exception to "as-is" (#173): the audited copy drops export_path.
		// It is a server-local filesystem path, and the chain is append-only and
		// readable by every role, so it could never be taken back out. The caller
		// still gets it in the body; the server log gets it for whoever runs the
		// box — the same split recoverStream uses for panic text.
		detail := map[string]any{"template": name, "error": err.Error()}
		body := map[string]any{"error": err.Error()}
		if inc, ok := result["incomplete"]; ok {
			body["incomplete"] = inc
			if m, isMap := inc.(map[string]any); isMap {
				if p, has := m["export_path"]; has {
					log.Printf("[teardown] /api/teardown/block %s incomplete; export written to %v", name, p)
				}
				m = maps.Clone(m)
				delete(m, "export_path")
				inc = m
			}
			detail["incomplete"] = inc
		}
		if !dry {
			d.auditAppend("teardown-block-error", httpx.Actor(r), detail)
		}
		if provision.IsError(err) {
			d.json(w, r, 400, body)
			return
		}
		d.logExc("/api/teardown/block", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	d.json(w, r, 200, map[string]any{"result": result})
	if !dry {
		d.auditAppend("teardown-block", httpx.Actor(r),
			withUnconfirmed(map[string]any{"template": name, "block": blockName}, result["unconfirmed"]))
	}
}

// --- POST /api/retag/block (server.py:6234) ----------------------------------

func (d *Deps) retagBlock(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/retag/block")
	if d.refusePreviewed(w, r, b) {
		return
	}
	templateName := bstr(b, "template")
	site := bstr(b, "site")
	address := bstr(b, "address")
	cidr := b["cidr"]
	status := bstr(b, "status")
	if status == "" {
		status = "available"
	}
	ipSpace := bstr(b, "ip_space")
	if ipSpace == "" {
		ipSpace = "default"
	}
	dry := provision.TruthyDry(b["dry"])

	esc, err := rest.CSPQ(ipSpace)
	if err != nil {
		d.logExc("/api/retag/block", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	// getStrictOrErr (ipam.go) distinguishes a failed read from a genuinely
	// empty one: a failed read must 502, not tell the caller their IP space
	// does not exist. It already writes the 502 itself on error.
	spaceResults, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/ip_space", map[string]string{"_filter": fmt.Sprintf(`name=="%s"`, esc)})
	if !ok {
		return
	}
	if len(spaceResults) == 0 {
		d.json(w, r, 400, map[string]any{"error": "IP space not found: " + ipSpace})
		return
	}
	spaceID := provision.PyStr(mapOf(spaceResults[0])["id"])
	blocks, err := d.prov(r).FindBlocksForRetag(spaceID, templateName, address, cidr, site)
	if err != nil {
		d.provErr(w, r, "/api/retag/block", err)
		return
	}
	changed, unconfirmed := []any{}, []any{}
	for _, blk := range blocks {
		res, err := d.prov(r).RetagBlock(mapOf(blk), status, dry)
		if err != nil {
			// RetagBlock PATCHes one address block per iteration, so this arm is
			// reached with len(changed) blocks ALREADY re-tagged upstream. Returning
			// through provErr discards `changed` and skips the retag-block entry at
			// the bottom, so a half-retagged estate was the one outcome the log never
			// mentioned — and block tags are what teardown filters select by, so the
			// blocks left carrying the new Status are exactly the ones that later go
			// missing from a cleanup. The count is the load-bearing field: it says
			// how far the loop got before it stopped. Modelled on teardown-site-error
			// and teardown-block-error.
			//
			// There is deliberately NO !dry gate here, unlike the sibling arms. A
			// dry run cannot reach this line: RetagBlock does its only fallible
			// work — the PATCH — inside `if !dryRun` and returns a nil error on a
			// dry run (provision/block.go:434-440), so `dry` is always false by the
			// time err is non-nil. The gate that used to sit here read as an active
			// control and was not one; no test could make it fire either way.
			d.auditAppend("retag-block-error", httpx.Actor(r), withUnconfirmed(map[string]any{
				"template": templateName,
				"status":   status,
				"count":    len(changed),
				"error":    err.Error()}, unconfirmed))
			if len(unconfirmed) > 0 {
				code, msg := 400, fmt.Sprintf("%s. %d earlier block(s) may or may not have been re-tagged. Check them under Create or edit an item.",
					err, len(unconfirmed))
				if !provision.IsError(err) {
					d.logExc("/api/retag/block", err)
					code, msg = 500, "internal error"
				}
				d.json(w, r, code, map[string]any{"status": status, "changed": changed, "unconfirmed": unconfirmed, "error": msg})
				return
			}
			d.provErr(w, r, "/api/retag/block", err)
			return
		}
		if res["unconfirmed"] == true {
			unconfirmed = append(unconfirmed, res)
			continue
		}
		changed = append(changed, res)
	}
	if len(unconfirmed) > 0 {
		d.json(w, r, 502, map[string]any{"status": status, "changed": changed, "unconfirmed": unconfirmed, "dry_run": dry,
			"error": fmt.Sprintf("%d block(s) may or may not have been re-tagged. Check them under Create or edit an item before trying again.", len(unconfirmed))})
	} else {
		res := map[string]any{"status": status, "changed": changed, "dry_run": dry}
		d.namePreviewed(r, dry, res)
		d.json(w, r, 200, res)
	}
	if !dry {
		d.auditAppend("retag-block", httpx.Actor(r),
			withUnconfirmed(map[string]any{"template": templateName, "status": status, "count": len(changed)}, unconfirmed))
	}
}

// withUnconfirmed adds how many writes got an unconfirmed answer to an audit
// row, when there were any.
func withUnconfirmed(detail map[string]any, list any) map[string]any {
	if l, _ := list.([]any); len(l) > 0 {
		detail["unconfirmed"] = len(l)
		detail["unconfirmed_items"] = l
	}
	return detail
}

// --- POST /api/drift/check (server.py:6264) ----------------------------------

func (d *Deps) driftCheck(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer d.recoverEdit(w, r, "/api/drift/check")
	name := bstr(b, "template")
	if name == "" {
		d.json(w, r, 400, map[string]any{"error": "template is required"})
		return
	}
	template, err := d.prov(r).LoadTemplate(name)
	if err != nil {
		d.provErr(w, r, "/api/drift/check", err)
		return
	}
	cfg, err := provision.TemplateToSiteConfig(template, provision.M{"ip_space": b["ip_space"]})
	if err != nil {
		d.provErr(w, r, "/api/drift/check", err)
		return
	}
	live, err := d.prov(r).QuerySiteLive(cfg.Site, cfg.IPSpace, cfg.DNSView, cfg.DNSZone())
	if err != nil {
		d.provErr(w, r, "/api/drift/check", err)
		return
	}
	d.json(w, r, 200, provision.DetectDrift(template, live, cfg.Site))
}

// --- shared small helpers ----------------------------------------------------

// provErr maps an engine error to Python's split handling: a *provision.Error
// (the `except ProvisionError` branch) -> 400 {"error": msg}; any other error
// (the `except Exception` branch) -> logged 500 {"error": "internal error"}.
func (d *Deps) provErr(w http.ResponseWriter, r *http.Request, label string, err error) {
	if provision.IsError(err) {
		d.json(w, r, 400, map[string]any{"error": err.Error()})
		return
	}
	d.logExc(label, err)
	d.json(w, r, 500, map[string]any{"error": "internal error"})
}

// invalidTemplateMessage turns ValidateTemplate's errors[] into one sentence
// the person who has to fix it can act on: which file, which line of it, what
// is wrong, and that nothing was created. The reader of this frame is an
// operator looking at a form, not a Go developer reading a stack trace, so it
// says the file name and the YAML path — never an engine error string.
//
// Every offending field is listed, not just the first: a half-corrected
// template comes straight back here on the next attempt.
func invalidTemplateMessage(name string, errs []provision.M) string {
	var parts []string
	for _, e := range errs {
		field := strings.TrimSpace(provision.PyStr(e["field"]))
		msg := strings.TrimSpace(provision.PyStr(e["message"]))
		switch {
		case field == "":
			parts = append(parts, msg)
		case msg == "":
			parts = append(parts, field)
		default:
			parts = append(parts, field+" — "+msg)
		}
	}
	// Empty only if validation failed with no error entries, which no current
	// rule produces. Kept so the operator never gets a dangling sentence.
	if len(parts) == 0 {
		return fmt.Sprintf("The template file %s has a problem, so nothing was created. Check the file and try again.", name)
	}
	return fmt.Sprintf("The template file %s has a problem, so nothing was created: %s. Fix the template file and try again.",
		name, strings.Join(parts, "; "))
}

// emitter adapts an sse.Emit to a provision.Emitter (identical signature).
func emitter(e sse.Emit) provision.Emitter { return provision.Emitter(e) }

// noopEmit is Python's `lambda _obj: None` for the non-streaming POST routes.
var noopEmit = provision.Emitter(func(map[string]any) {})

// parseRegions is the seed/teardown region parsing (server.py:5555): split on
// commas, trim+lowercase, drop empties, default to amer,emea,apac.
func parseRegions(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		raw = "amer,emea,apac"
	}
	var out []string
	for _, p := range strings.Split(raw, ",") {
		if s := strings.ToLower(strings.TrimSpace(p)); s != "" {
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		out = []string{"amer", "emea", "apac"}
	}
	return out
}

// ipSpaceOverride is `qp.get("ip_space","").strip() or None` (server.py:5558):
// an empty override is nil so the template/default value is used downstream.
func ipSpaceOverride(qp provision.M) any {
	if s := strings.TrimSpace(provision.PyStr(qp["ip_space"])); s != "" {
		return s
	}
	return nil
}

func summaryAppend(summary map[string]any, key, val string) {
	cur, _ := summary[key].([]any)
	summary[key] = append(cur, val)
}

func lenOf(summary map[string]any, key string) int {
	cur, _ := summary[key].([]any)
	return len(cur)
}

// terminalFrame builds the seed/teardown stream's final `{"done":true,...}`
// payload. Before this, the terminal frame carried only the raw summary
// (arrays of template paths under "succeeded"/"failed"/"skipped") and the
// client had no cheap signal to distinguish "every template failed" from "every
// template succeeded" — both looked like a bare `done:true`. This adds explicit
// integer counts (and a total) alongside the untouched summary arrays, so the
// UI can branch on outcome instead of inferring success from mere completion.
func terminalFrame(summary map[string]any) map[string]any {
	succeeded, failed, skipped := lenOf(summary, "succeeded"), lenOf(summary, "failed"), lenOf(summary, "skipped")
	unknown, _ := summary["unconfirmed"].([]any)
	frame := map[string]any{
		"done":      true,
		"summary":   summary,
		"succeeded": succeeded,
		"failed":    failed,
		"skipped":   skipped,
		"total":     succeeded + failed + skipped + len(unknown),
	}
	if len(unknown) > 0 {
		names := make([]string, 0, len(unknown))
		for _, t := range unknown {
			names = append(names, provision.PyStr(t))
		}
		frame["unconfirmed"] = len(unknown)
		frame["unconfirmed_note"] = fmt.Sprintf("%d template(s) may or may not be fully removed: %s. Check them under Create or edit an item.",
			len(unknown), strings.Join(names, ", "))
		if failed > 0 {
			frame["unconfirmed_note"] = fmt.Sprintf("%s %d other template(s) failed.", frame["unconfirmed_note"], failed)
		}
	}
	return frame
}

func mapOf(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func parseIntStr(s string) (int, bool) {
	n, err := strconv.Atoi(strings.TrimSpace(s))
	return n, err == nil
}

func firstRowLocal(resp any) map[string]any {
	m := mapOf(resp)
	if rows, ok := m["results"].([]any); ok && len(rows) > 0 {
		return mapOf(rows[0])
	}
	if res, ok := m["result"]; ok && res != nil {
		return mapOf(res)
	}
	return map[string]any{}
}

// stream is how every SSE handler opens: a caller below role need gets a 403
// JSON body, everyone else gets the event stream, with recoverStream guarding
// run against a panic.
func (d *Deps) stream(w http.ResponseWriter, r *http.Request, need string, run func(emit sse.Emit)) {
	if !d.roleGate(r, need) {
		d.json(w, r, 403, map[string]any{"ok": false, "error": need + " required"})
		return
	}
	emit, ok := sse.Start(w, d.sseCORS(w, r))
	if !ok {
		return
	}
	defer d.recoverStream(&emit, r)
	run(emit)
}

// recoverStream is the panic guard for the SSE streams, deferred by stream.
//
// THEY HAD NONE. Every JSON handler in this package defers recoverEdit; not one
// of the streams did, and sse.go's own comment ("nothing to recover mid-stream")
// was about a failed write to a disconnected client, not about a panic in the
// engine. So a nil dereference anywhere inside a provisioning or teardown run
// took down the whole server process — mid-teardown, with a partially deleted
// tenant, no summary, and the operator seeing only a dropped connection.
//
// Found by executing one: with the write lock temporarily disabled to prove its
// refusals were load-bearing, a teardown request on a Deps with no provisioning
// engine panicked in SiteTemplateRelPaths and killed the test binary. Nothing had
// ever run these handlers to the point of a panic before.
//
// The response headers and a 200 are already sent by the time anything in the
// run can fail, so there is no status code left to change. What it can do is tell
// the client the run STOPPED and did not finish — never emit a summary, which
// would read as a completed run. The event uses the same {"error": ...} shape the
// streams already emit for a failed template, so the existing UI handling applies
// without change.
//
// emit is taken by pointer so this reads whatever closure the handler holds at
// the moment of the panic, not a copy captured when the defer was set up.
func (d *Deps) recoverStream(emit *sse.Emit, r *http.Request) {
	rec := recover()
	if rec == nil {
		return
	}
	path := r.URL.Path
	d.logExc(path, rec)
	// The frame below sends the operator to the audit log — and for the
	// provisioning and teardown streams the panic unwinds past every auditAppend
	// in the handler, so that log held NOTHING about the run. The message pointed
	// at an empty page during an incident, which is worse than saying nothing: it
	// reads as "nothing had been applied yet". This entry makes it true. It is the
	// only record of the run that can exist once the stack has unwound, so it is
	// unconditional — there is no dry-run flag to consult that recoverStream can
	// trust after a panic of unknown origin.
	//
	// The panic text stays out of it, for the same reason it stays out of the
	// operator's frame: it can carry internal detail. It is in the server log
	// (logExc, above), which is where the cause belongs. What this row records is
	// that a run aborted, on which route, by whom.
	//
	// Guarded on d.Audit because this function runs while the stack is already
	// unwinding: auditAppend on a nil log would panic here and kill the process,
	// which is the one thing recoverStream exists to prevent.
	if d.Audit != nil {
		d.auditAppend("stream-aborted", httpx.Actor(r), map[string]any{"route": path})
	}
	// Both halves of this nil check are UNREACHABLE today and are kept only as
	// defence, which this comment says out loud so it is not read as a live
	// control: its one call site, stream, passes &emit on a local, so the pointer
	// is never nil, and it returns early unless sse.Start reported ok — and Start
	// returns a nil Emit only together with ok == false (sse/sse.go:29-33), so the
	// closure is never nil either. It stays because this function runs while the
	// stack is already unwinding, exactly like the d.Audit guard above: calling
	// through a nil Emit here would panic inside a deferred recover and kill the
	// process, which is the one outcome recoverStream exists to prevent.
	if emit != nil && *emit != nil {
		// Deliberately not the panic text: it can carry internal detail, and the
		// operator's actionable fact is that the run stopped partway.
		(*emit)(map[string]any{
			"error": "the run stopped unexpectedly and did NOT finish — check the audit log for what was already applied, " +
				"and the server log for the cause",
			"aborted": true,
		})
	}
}
