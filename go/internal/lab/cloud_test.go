package lab

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestCloudInputRejectsCrossedFields(t *testing.T) {
	for _, fields := range []string{
		`{"cloud":"other"}`,
		`{"cloud":"aws","subscription":"11111111-1111-1111-1111-111111111111"}`,
		`{"cloud":"azure","subscription":"11111111-1111-1111-1111-111111111111","region":"eastus"}`,
		`{"cloud":"gcp","project":"my-project","region":"us-central1"}`,
	} {
		in := input()
		if err := json.Unmarshal([]byte(fields), &in); err != nil {
			t.Fatal(err)
		}
		if _, err := Clean(in); err == nil {
			t.Errorf("accepted wrong-cloud fields: %s", fields)
		}
	}
}

func TestOldBuildWithoutCloudTearsDownAsAWS(t *testing.T) {
	e, _, c := setup(t)
	b := built(t, e)
	raw, err := json.Marshal(b)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	_ = json.Unmarshal(raw, &fields)
	delete(fields, "cloud")
	raw, _ = json.Marshal(fields)
	var old Build
	_ = json.Unmarshal(raw, &old)
	if err := e.Store.Save(&old); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Teardown(ctx, old.ID); err != nil {
		t.Fatal(err)
	}
	if len(c.live) != 0 {
		t.Fatal("old AWS build left objects behind")
	}
	if !strings.Contains(strings.Join(c.calls, "\n"), "tofu destroy") {
		t.Fatal("old build did not destroy AWS")
	}
}

func TestCloudPreflightNamesMissingToolsAndLiveStatus(t *testing.T) {
	for _, tc := range []struct{ key, label, install string }{
		{"azure", "Azure", "brew install azure-cli"},
		{"gcp", "Google Cloud", "brew install --cask google-cloud-sdk"},
	} {
		t.Run(tc.key, func(t *testing.T) {
			e, _, _ := setup(t)
			e.Bin = func(string) string { return "" }
			in := input()
			in.Cloud = tc.key
			in.Profile = ""
			in.Subscription = "11111111-1111-1111-1111-111111111111"
			in.Project = "demo-project"
			if tc.key == "azure" {
				in.Project = ""
				in.Region = "eastus"
			} else {
				in.Subscription = ""
				in.Region = "us-central1"
			}
			checks := e.PreflightInput(ctx, in)
			raw, _ := json.Marshal(checks)
			for _, want := range []string{tc.install, tc.label + " labs have not yet been run against a live account."} {
				if !strings.Contains(string(raw), want) {
					t.Errorf("missing %s in %s", want, raw)
				}
			}
		})
	}
}

func TestCloudPreflightShowsAccountRepair(t *testing.T) {
	e, _, c := gcpSetup(t)
	c.project = "another-project"
	var fixes []string
	for _, check := range e.PreflightInput(ctx, gcpInput()) {
		if !check.OK {
			fixes = append(fixes, check.Fix)
		}
	}
	if !strings.Contains(strings.Join(fixes, " "), "gcloud config set project bloxsmith-test") {
		t.Fatalf("preflight hid the account repair: %v", fixes)
	}
}
