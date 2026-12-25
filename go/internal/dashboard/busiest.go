package dashboard

import "strings"

// IsDomain reports whether s is a domain name a list can hold.
func IsDomain(s string) bool { return isFQDN(canonDomain(s)) }

// CanonDomain is the form of a domain name that a list write sends.
func CanonDomain(s string) string { return canonDomain(s) }

// NeverAdd splits domains into those to keep and those on the never-add list.
// A domain is left out when it is a never-add site, or is under one, or has one
// under it: a custom list entry also covers the names under it, so adding
// google.com would let www.google.com in too.
func NeverAdd(domains, never []string) (keep, left []string) {
	nv := make([]string, 0, len(never))
	for _, n := range never {
		if c := canonDomain(n); c != "" {
			nv = append(nv, c)
		}
	}
	under := func(a, b string) bool { return a == b || strings.HasSuffix(a, "."+b) }
	for _, d := range domains {
		out := false
		for _, n := range nv {
			if under(d, n) || under(n, d) {
				out = true
				break
			}
		}
		if out {
			left = append(left, d)
		} else {
			keep = append(keep, d)
		}
	}
	return keep, left
}
