package server

import (
	"strings"
	"testing"
)

// The AI only fills answers. Anything outside the known jobs and answers, or
// in the wrong shape, is dropped before it reaches the page.
func TestParsePlan_KeepsOnlyKnownJobsAndCleanAnswers(t *testing.T) {
	raw := `Sure! {"jobs":[
	  {"job":"branch","answers":{"site":"Austin-Lab","region":"AMER","space_id":"ipam/ip_space/x"},"says":"Set up austin-lab"},
	  {"job":"demo","answers":{"customer":"acme bank","region":"emea","include_server":true}},
	  {"job":"network","answers":{"cidr":16,"name":"big"}},
	  {"job":"delete_everything","answers":{}}
	],"unclear":""}`
	jobs, _ := parsePlan(raw)
	if len(jobs) != 3 {
		t.Fatalf("jobs = %v, want branch, demo, network", jobs)
	}
	b := jobs[0]["answers"].(map[string]any)
	if b["site"] != "austin-lab" || b["region"] != "amer" || b["space_id"] != nil {
		t.Fatalf("branch answers = %v", b)
	}
	d := jobs[1]["answers"].(map[string]any)
	if d["customer"] != nil || d["include_server"] != true {
		t.Fatalf("demo answers = %v, want the bad customer name dropped", d)
	}
	if n := jobs[2]["answers"].(map[string]any); n["cidr"] != nil || n["name"] != "big" {
		t.Fatalf("network answers = %v, want the /16 dropped", n)
	}
	if says := jobs[0]["says"]; says != "Filled in: site austin-lab, in the Americas. Check the rest in the form." {
		t.Fatalf("says = %q, want it written from the answers, not the AI", says)
	}
	if jobs, why := parsePlan("no json here"); len(jobs) != 0 || why == "" {
		t.Fatalf("unreadable answer = %v %q", jobs, why)
	}
}

// Ask AI's fill_job: the same jobs and answers as Plan it, but a value that is
// not allowed refuses the whole job with a plain sentence, rather than filling
// a form half way.
func TestCheckJob_FillsKnownAnswersAndRefusesTheRest(t *testing.T) {
	job, why := checkJob("dns", map[string]any{"name_in_zone": "www", "type": "a", "value": "10.250.1.20"})
	if why != "" || job["job"] != "dns" {
		t.Fatalf("good dns job refused: %v %q", job, why)
	}
	if a := job["answers"].(map[string]any); a["type"] != "A" || a["value"] != "10.250.1.20" {
		t.Fatalf("answers = %v", a)
	}
	if !strings.HasPrefix(job["says"].(string), "Filled in: name www") {
		t.Fatalf("says = %q", job["says"])
	}
	for _, c := range []struct {
		job     string
		answers map[string]any
		want    string
	}{
		{"delete_everything", nil, "Bloxsmith has no job like that, so no form was filled in."},
		{"dns", map[string]any{"type": "MX"}, `Add a DNS record cannot take "MX" as its Type, so the form was not filled in.`},
		{"dns", map[string]any{"zone_id": "dns/auth_zone/x"}, "Add a DNS record has no field like that, so the form was not filled in."},
		{"network", map[string]any{"cidr": 16.0}, `Create a network cannot take "16" as its Size, so the form was not filled in.`},
	} {
		got, why := checkJob(c.job, c.answers)
		if got != nil || why != c.want {
			t.Errorf("checkJob(%q, %v) = %v %q, want refused with %q", c.job, c.answers, got, why, c.want)
		}
	}
}
