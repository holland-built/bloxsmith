package ai

import (
	"encoding/json"
	"regexp"
	"strings"
)

// cutShortNote is added to an answer that is still cut off after the one retry
// with more room.
const cutShortNote = "This answer was cut short because it ran out of room."

// cutText is what can be shown from a reply that stopped on "length".
type cutText struct {
	text string
	// whole: the answer itself had ended, so only what came after it was cut.
	whole bool
}

// answerStartRE is where the answer's text begins in the JSON the model writes.
var answerStartRE = regexp.MustCompile(`"answer"\s*:\s*"`)

// readCut pulls the answer's text out of a cut-off reply. The reply is usually
// the start of {"answer": "...", so it does not parse, and shown as it is the
// reader would see raw JSON. Thinking is never an answer, so none of it counts.
func readCut(content string) cutText {
	s := strings.TrimSpace(thinkRE.ReplaceAllString(content, ""))
	if i := strings.Index(s, "<think>"); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	if loc := answerStartRE.FindStringIndex(s); loc != nil {
		s = s[loc[1]:]
		end, whole := len(s), false
		for i := 0; i < len(s); i++ {
			if s[i] == '\\' {
				i++
			} else if s[i] == '"' {
				end, whole = i, true
				break
			}
		}
		// Some models put real line breaks inside the string, which JSON refuses.
		s = strings.NewReplacer("\n", `\n`, "\r", "", "\t", `\t`).Replace(s[:end])
		// Cut inside an escape (\ or \u00), the last few bytes do not decode.
		for ; s != ""; s = s[:len(s)-1] {
			var text string
			if json.Unmarshal([]byte(`"`+s+`"`), &text) == nil {
				return cutText{strings.TrimSpace(text), whole}
			}
		}
		return cutText{}
	}
	// JSON that stopped before the answer has nothing to show.
	s = strings.TrimSpace(fenceRE.ReplaceAllString(s, ""))
	if strings.HasPrefix(s, "{") || strings.HasPrefix(s, "`") {
		return cutText{}
	}
	return cutText{text: s}
}

func (c cutText) longer(d cutText) cutText {
	if len(d.text) > len(c.text) {
		return d
	}
	return c
}

// json is the reply in the shape parseAIResponse reads.
func (c cutText) json() string {
	answer := c.text
	if !c.whole {
		answer += "\n\n" + cutShortNote
	}
	b, _ := json.Marshal(map[string]any{"answer": answer, "suggestions": []string{}})
	return string(b)
}
