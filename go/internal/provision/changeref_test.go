package provision

import (
	"reflect"
	"testing"
)

func TestStampRef_AddsTagAndCommentKeepingTheRest(t *testing.T) {
	body := M{"comment": "pool", "tags": M{"Site": "a"}}
	stampRef(body, " CHG1 ")
	if body["comment"] != "[CHG1] pool" || !reflect.DeepEqual(body["tags"], M{"Site": "a", "change_ref": "CHG1"}) {
		t.Fatalf("got %v", body)
	}
	bare := M{"fqdn": "x."}
	stampRef(bare, "CHG1")
	if bare["comment"] != "[CHG1]" || !reflect.DeepEqual(bare["tags"], M{"change_ref": "CHG1"}) {
		t.Fatalf("got %v", bare)
	}
}

func TestStampRef_NoRefLeavesTheBodyAlone(t *testing.T) {
	body := M{"fqdn": "x."}
	stampRef(body, "")
	if len(body) != 1 {
		t.Fatalf("body changed: %v", body)
	}
}

// Block provisioning: every created block carries the reference.
func TestBlockProvision_StampsEveryBlock(t *testing.T) {
	e, f := newBlockAPIHarness(t)
	cfg := nestedBlockConfig()
	cfg.ChangeRef = "CHG0012345"
	if _, err := e.NewBlockProvisioner(cfg, func(M) {}).Provision(false); err != nil {
		t.Fatal(err)
	}
	posts := f.posts()
	if len(posts) != 2 {
		t.Fatalf("%d creates", len(posts))
	}
	for i, p := range posts {
		if getMap(p, "tags")["change_ref"] != "CHG0012345" || pyStr(p["comment"]) == "" || pyStr(p["comment"])[:12] != "[CHG0012345]" {
			t.Fatalf("create %d not stamped: %v", i, p)
		}
	}
}

func TestBlockProvision_NoRefSendsNoChangeRef(t *testing.T) {
	e, f := newBlockAPIHarness(t)
	if _, err := e.NewBlockProvisioner(nestedBlockConfig(), func(M) {}).Provision(false); err != nil {
		t.Fatal(err)
	}
	for _, p := range f.posts() {
		if _, has := getMap(p, "tags")["change_ref"]; has {
			t.Fatalf("change_ref appeared with no ref: %v", p)
		}
	}
}

func TestConfigsCarryTheReferenceParam(t *testing.T) {
	bc, err := TemplateToBlockConfig(M{"address_blocks": []any{M{"address": "10.0.0.0", "cidr": 16}}}, M{"change_ref": "CHG5"})
	if err != nil || bc.ChangeRef != "CHG5" {
		t.Fatalf("block config: %v %v", bc, err)
	}
}
