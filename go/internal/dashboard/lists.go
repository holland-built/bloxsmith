package dashboard

// List and policy helpers shared by Risky names and History.
import (
	"fmt"
	"log"
	"strconv"
	"strings"
)

const (
	MaxListDomains = 50000
	MaxCustomLists = 100
	listChunk      = 1000
	atcfw          = "/api/atcfw/v1"
)

// CustomLists reads only the choices needed for website suggestions.
func (s *Service) CustomLists() ([]any, error) {
	return s.Rest.GetStrict(atcfw+"/named_lists", map[string]string{
		"_filter": `type=="custom_list"`, "_fields": "id,name,item_count,policies", "_limit": "1000"})
}

// ListTargets is what the page offers to pick from: custom lists, policies
// (with their rules, so the position can be shown) and custom redirect pages.
func (s *Service) ListTargets() (map[string]any, error) {
	lists, err := s.CustomLists()
	if err != nil {
		return nil, err
	}
	policies, err := s.Rest.GetStrict(atcfw+"/security_policies", map[string]string{
		"_fields": "id,name,rules,is_default", "_limit": "1000"})
	if err != nil {
		return nil, err
	}
	redirects, err := s.Rest.GetStrict(atcfw+"/custom_redirects", map[string]string{"_fields": "name", "_limit": "1000"})
	if err != nil {
		log.Printf("lists: custom_redirects fetch failed: %v", err)
	}
	names := []string{}
	for _, r := range redirects {
		if n := fmt.Sprint(asMap(r)["name"]); n != "" {
			names = append(names, n)
		}
	}
	result := map[string]any{"lists": lists, "policies": policies, "redirects": names}
	if err != nil {
		result["redirects_unavailable"] = true
	}
	return result, nil
}

func intOf(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		if n == float64(int(n)) {
			return int(n), true
		}
	case int:
		return n, true
	case string:
		i, err := strconv.Atoi(strings.TrimSpace(n))
		return i, err == nil
	}
	return 0, false
}

// ruleView is a rule the way the preview shows it.
func ruleView(r map[string]any) map[string]any {
	v := map[string]any{"type": r["type"], "data": r["data"], "action": r["action"]}
	if to, _ := r["redirect_name"].(string); to != "" {
		v["redirect_name"] = to
	}
	return v
}

// readPolicy gets one policy as the object PUT will send back.
func (s *Service) readPolicy(id int) (map[string]any, int, error) {
	body, status, err := s.Rest.GetEx(fmt.Sprintf("%s/security_policies/%d", atcfw, id), nil)
	if err != nil || status != 200 {
		return nil, status, fmt.Errorf("could not read the policy (%s)", httpWord(status))
	}
	pol := asMap(asMap(body)["results"])
	if len(pol) == 0 {
		return nil, 502, fmt.Errorf("the policy came back empty")
	}
	return pol, 200, nil
}

// readList gets one custom list with its items.
func (s *Service) readList(id int) (map[string]any, int, error) {
	body, status, err := s.Rest.GetEx(fmt.Sprintf("%s/named_lists/%d", atcfw, id), nil)
	if err != nil || status != 200 {
		return nil, status, fmt.Errorf("could not read the list (%s)", httpWord(status))
	}
	l := asMap(asMap(body)["results"])
	if len(l) == 0 {
		return nil, 502, fmt.Errorf("the list came back empty")
	}
	return l, 200, nil
}

func httpWord(status int) string {
	if status == 0 {
		return "no answer"
	}
	return fmt.Sprintf("HTTP %d", status)
}

func itemSet(l map[string]any) map[string]bool {
	have := map[string]bool{}
	for _, it := range asSlice(l["items"]) {
		if s, ok := it.(string); ok {
			have[canonDomain(s)] = true
		}
	}
	return have
}

func chunk(xs []string, n int) [][]string {
	var out [][]string
	for len(xs) > n {
		out = append(out, xs[:n])
		xs = xs[n:]
	}
	if len(xs) > 0 {
		out = append(out, xs)
	}
	return out
}

func described(ds []string) []any {
	out := make([]any, 0, len(ds))
	for _, d := range ds {
		out = append(out, map[string]any{"item": d, "description": "Added by Bloxsmith"})
	}
	return out
}

// lostRules names each rule from before that is missing from after, in order.
func lostRules(before, after []any) []any {
	key := func(r any) string {
		m := asMap(r)
		return fmt.Sprint(m["type"], "\x00", m["data"], "\x00", m["action"])
	}
	j := 0
	var lost []any
	for _, b := range before {
		k, start, found := key(b), j, false
		for j < len(after) {
			j++
			if key(after[j-1]) == k {
				found = true
				break
			}
		}
		if !found {
			lost = append(lost, ruleView(asMap(b)))
			j = start
		}
	}
	return lost
}
