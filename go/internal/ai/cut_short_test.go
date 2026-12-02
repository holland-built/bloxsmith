package ai

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// A reply that stops on "length" with some text in it is cut off too, not only
// an empty one. It gets the same single retry with more room.

const cutNote = "This answer was cut short because it ran out of room."

// cutRound is a round the provider stopped on length, as raw message content.
func cutRound(content string) string {
	c, _ := json.Marshal(content)
	return `{"choices":[{"finish_reason":"length","message":{"content":` + string(c) + `}}],"usage":{"total_tokens":10}}`
}

func askCut(t *testing.T, responses ...string) (map[string]any, []map[string]any) {
	t.Helper()
	srv, seen := chatScript(t, responses...)
	svc := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" }))
	return svc.HandleQuery(context.Background(), "q", ""), *seen
}

func TestCutTextRetriesOnceWithMoreRoom(t *testing.T) {
	out, seen := askCut(t,
		cutRound(`{"answer": "**You have 620 su`),
		`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"You have 620 subnets.\",\"suggestions\":[]}"}}],"usage":{"total_tokens":10}}`,
	)
	if out["answer"] != "You have 620 subnets." {
		t.Fatalf("answer = %q, want the whole answer from the retry", out["answer"])
	}
	if len(seen) != 2 || seen[0]["max_tokens"].(float64) != 1024 || seen[1]["max_tokens"].(float64) != 3072 {
		t.Fatalf("want one call at 1024 and one retry at 3072, got %d calls", len(seen))
	}
}

// Still cut off: the longer text, its JSON wrapper gone, and one sentence.
func TestCutTextTwiceKeepsTheLongerAndSaysSo(t *testing.T) {
	long := `{"answer": "**You have 620 subnets.**\nThe first is \"core\" and the nex`
	for _, order := range [][2]string{{`{"answer": "**You ha`, long}, {long, `{"answer": "**You ha`}} {
		out, _ := askCut(t, cutRound(order[0]), cutRound(order[1]))
		want := "**You have 620 subnets.**\nThe first is \"core\" and the nex\n\n" + cutNote
		if out["answer"] != want {
			t.Errorf("answer = %q\nwant     %q", out["answer"], want)
		}
	}
}

// Plain prose cut off twice, and a reply cut inside an escape or a thought.
func TestCutTextShapes(t *testing.T) {
	for _, tc := range []struct{ name, in, want string }{
		{"prose", "You have many sub", "You have many sub\n\n" + cutNote},
		{"cut in an escape", `{"answer": "One.\`, "One.\n\n" + cutNote},
		{"cut in a unicode escape", `{"answer": "One.\u00`, "One.\n\n" + cutNote},
		{"real line break", "{\"answer\": \"One.\nTw", "One.\nTw\n\n" + cutNote},
		{"fenced", "```json\n{\"answer\": \"One. Tw", "One. Tw\n\n" + cutNote},
		{"answer whole, suggestions cut", `{"answer": "All of it.", "suggestions": ["sho`, "All of it."},
		{"cut before the answer", `{"ans`, ""},
	} {
		out, _ := askCut(t, cutRound(tc.in), cutRound(tc.in))
		if tc.want == "" {
			if a := out["answer"].(string); !strings.Contains(a, "ran out of room") || strings.Contains(a, "{") {
				t.Errorf("%s: answer = %q", tc.name, a)
			}
		} else if out["answer"] != tc.want {
			t.Errorf("%s: answer = %q, want %q", tc.name, out["answer"], tc.want)
		}
	}
	// Only thinking came out: none of it is an answer, so none is shown.
	out, _ := askCut(t, cutRound("<think>the user wants"), cutRound("<think>the user wants subnets"))
	if a := out["answer"].(string); !strings.Contains(a, "ran out of room") || strings.Contains(a, "the user wants") {
		t.Errorf("thinking only: answer = %q", a)
	}
}

// The retry can fail (a bigger call is likelier to hit a limit). The text
// already in hand is better than an error.
func TestCutTextSurvivesAFailedRetry(t *testing.T) {
	out, _ := askCut(t, cutRound(`{"answer": "You have 620 su`), `not json`)
	if out["answer"] != "You have 620 su\n\n"+cutNote {
		t.Fatalf("answer = %q", out["answer"])
	}
}

// The last call, after every lookup round is used, is cut off the same way.
func TestCutTextOnTheLastCall(t *testing.T) {
	rounds := []string{}
	for range 6 {
		rounds = append(rounds, toolCallRound)
	}
	rounds = append(rounds, cutRound(`{"answer": "Two sub`), cutRound(`{"answer": "Two subnets ar`))
	out, _ := askCut(t, rounds...)
	if out["answer"] != "Two subnets ar\n\n"+cutNote {
		t.Fatalf("answer = %q", out["answer"])
	}
}
