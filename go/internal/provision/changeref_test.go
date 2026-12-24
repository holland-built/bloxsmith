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
