package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestIPHistoryCQIDQueryAndNewestFirst(t *testing.T) {
	s, seen, _ := recordingCubeService(t, `{"result":{"data":[{"IpHistoryV1.ip":"192.0.2.1","IpHistoryV1.from_time":"2026-12-01T00:00:00.000"},{"IpHistoryV1.ip":"192.0.2.2","IpHistoryV1.from_time":"2026-12-10T00:00:00.000"}]}}`)
	out := s.FetchIPHistory(context.Background(), "asset-1", "")
	if out["availability"] != "ok" {
		t.Fatalf("%v", out)
	}
	rows := out["rows"].([]map[string]any)
	if rows[0]["ip"] != "192.0.2.2" {
		t.Fatalf("not newest first: %v", rows)
	}
	var q map[string]any
	if len(seen()) != 1 {
		t.Fatalf("reads: %v", seen())
	}
	if err := json.Unmarshal([]byte(seen()[0]), &q); err != nil {
		t.Fatal(err)
	}
	if q["order"].(map[string]any)["IpHistoryV1.from_time"] != "desc" || q["limit"] != float64(201) {
		t.Fatalf("query: %v", q)
	}
	f := q["filters"].([]any)[0].(map[string]any)
	if f["member"] != "IpHistoryV1.cqid" || f["operator"] != "equals" || f["values"].([]any)[0] != "asset-1" {
		t.Fatalf("filter: %v", f)
	}
	if !strings.Contains(out["note"].(string), "what Infoblox has on record") {
		t.Fatalf("missing limitation: %v", out)
	}
}

func TestIPHistoryNormalizesIPv6AndRejectsNonAddress(t *testing.T) {
	s, seen, _ := recordingCubeService(t, `{"result":{"data":[]}}`)
	s.FetchIPHistory(context.Background(), "", "2001:0db8:0000:0000:0000:0000:0000:0001")
	if len(seen()) != 1 || !strings.Contains(seen()[0], `"member":"IpHistoryV1.ip"`) || !strings.Contains(seen()[0], `"2001:db8::1"`) {
		t.Fatalf("query: %v", seen())
	}
	for _, ip := range []string{"not-an-address", "192.0.2.1/24", "fe80::1%en0", ""} {
		out := s.FetchIPHistory(context.Background(), "", ip)
		if out["availability"] != "error" || out["reason"] == "" {
			t.Errorf("%q: %v", ip, out)
		}
	}
	if out := s.FetchIPHistory(context.Background(), "asset-1", "192.0.2.1"); out["availability"] != "error" {
		t.Errorf("ambiguous lookup: %v", out)
	}
	if len(seen()) != 1 {
		t.Fatalf("invalid input went upstream: %v", seen())
	}
}

func TestIPHistoryEmptyAndFailureDiffer(t *testing.T) {
	for _, tc := range []struct{ body, state string }{{`{"result":{"data":[]}}`, "empty"}, {`{"error":"unavailable"}`, "error"}} {
		s, _, _ := recordingCubeService(t, tc.body)
		out := s.FetchIPHistory(context.Background(), "asset-1", "")
		if out["availability"] != tc.state || out["reason"] == "" {
			t.Errorf("%s: %v", tc.state, out)
		}
	}
}

func TestIPHistoryCutoffHasNoTotal(t *testing.T) {
	for _, n := range []int{200, 201} {
		rows := make([]map[string]any, n)
		for i := range rows {
			rows[i] = map[string]any{"IpHistoryV1.ip": "192.0.2.1", "IpHistoryV1.from_time": fmt.Sprintf("2026-12-10T00:%02d:%02d.000", i/60, i%60)}
		}
		b, _ := json.Marshal(map[string]any{"result": map[string]any{"data": rows}})
		s, _, _ := recordingCubeService(t, string(b))
		out := s.FetchIPHistory(context.Background(), "asset-1", "")
		if len(out["rows"].([]map[string]any)) != 200 || out["truncated"] != (n > 200) {
			t.Fatalf("n=%d: %v", n, out)
		}
		if _, exists := out["total"]; exists {
			t.Fatal("a capped history must not claim a total")
		}
	}
}

func TestIPHistoryMalformedRowsAreErrors(t *testing.T) {
	for _, row := range []string{`{}`, `{"IpHistoryV1.ip":"not-an-ip","IpHistoryV1.from_time":"2026-12-10T10:00:00.000"}`, `{"IpHistoryV1.ip":"192.0.2.1","IpHistoryV1.from_time":"invalid"}`} {
		s, _, _ := recordingCubeService(t, `{"result":{"data":[`+row+`]}}`)
		out := s.FetchIPHistory(context.Background(), "asset-1", "")
		if out["availability"] != "error" || out["reason"] == "" {
			t.Errorf("malformed feed accepted: %v", out)
		}
	}
}
