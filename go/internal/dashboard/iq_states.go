package dashboard

import (
	"context"
	"encoding/json"
)

// nil means unreadable. An empty array is authoritative (no transitions).
func (s *Service) iqList(ctx context.Context, tool string, args map[string]any, fields ...string) []any {
	args["format"] = "json"
	text, err := s.Mcp.CallTool(ctx, "iq-actions_"+tool, args)
	var reply map[string]any
	if err != nil || json.Unmarshal([]byte(text), &reply) != nil || reply["error"] != nil || reply["success"] == false {
		return nil
	}
	for _, field := range fields {
		if rows, ok := reply[field].([]any); ok {
			return rows
		}
	}
	return nil
}

// Accept explicit destination keys only. A label or a source state isn't a destination.
func transitionKeys(rows []any) map[string]bool {
	if rows == nil {
		return nil
	}
	keys := map[string]bool{}
	for _, v := range rows {
		row := asMap(v)
		key := orStr(getStr(v), row["to_status_key"], row["status_key"], row["key"])
		if key == "" {
			return nil
		}
		keys[key] = true
	}
	return keys
}

type ActionChoices struct {
	States   map[string]string `json:"states"`
	Fallback bool              `json:"fallback"`
}

func (s *Service) ActionStates(ctx context.Context, id string) ActionChoices {
	legacy := ActionChoices{map[string]string{"active": "Open", "resolved": "Resolved"}, true}
	if s.Mcp == nil || s.Mcp.Initialize(ctx) != nil {
		return legacy
	}
	rows := s.iqList(ctx, "list_action_states", map[string]any{"include_archived": false}, "states", "action_states")
	allowed := transitionKeys(s.iqList(ctx, "list_allowed_transitions", map[string]any{"id": id}, "allowed_transitions", "transitions"))
	states := map[string]string{}
	for _, v := range rows {
		row := asMap(v)
		key := orStr(row["status_key"], row["key"])
		settable, ok := row["operator_settable"].(bool)
		if !ok || key == "" {
			rows = nil
			break
		}
		if settable && row["archived"] != true {
			states[key] = orStr(row["status_label"], row["label"], key)
		}
	}
	// Never broaden a readable restriction when the other read failed.
	if rows == nil || allowed == nil {
		for k := range legacy.States {
			if rows != nil && states[k] == "" || allowed != nil && !allowed[k] {
				delete(legacy.States, k)
			}
		}
		return legacy
	}
	for k := range states {
		if !allowed[k] {
			delete(states, k)
		}
	}
	return ActionChoices{states, false}
}
