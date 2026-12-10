package edit

import (
	"fmt"
	"regexp"
	"strings"
)

// CHANGE REFERENCE. A tenant can require a ticket number (CHG0012345) on every
// live change. The server checks it (internal/server/changeref.go) and puts it
// in the request body under ChangeRefKey; this file writes it on the object, as
// the tag change_ref and as a "[REF] " prefix on the comment. With no
// reference in the body every function here returns what it was given.

// ChangeRefKey is the body field and the tag name.
const ChangeRefKey = "change_ref"

// leadingRefRe is an earlier "[REF] " prefix at the start of a comment.
var leadingRefRe = regexp.MustCompile(`^\[([A-Za-z0-9_-]{1,64})\](?: +|$)`)

var changeRefRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// ValidChangeRef trims s and says whether it is 1 to 64 letters, digits, dashes
// or underscores. No spaces, so the comment prefix and tag value stay clean.
func ValidChangeRef(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, changeRefRe.MatchString(s)
}

// refOf is the reference a request body carries, or "".
func refOf(body M) string { return strOr(body, ChangeRefKey) }

// stampComment is "[REF] comment", or the comment unchanged with no ref.
func stampComment(comment, ref string) string { return stampCommentOver(comment, ref, "") }

// stampCommentOver is stampComment for an update. A leading "[X] " is dropped
// only when X is the new ref or oldRef, the change_ref tag the object already
// had: that prefix is ours, so editing twice never gives "[CHG1] [CHG1] note".
// Any other bracket ("[production] router") is the user's text and is kept.
func stampCommentOver(comment, ref, oldRef string) string {
	if ref == "" {
		return comment
	}
	if m := leadingRefRe.FindStringSubmatch(comment); m != nil && (m[1] == ref || (oldRef != "" && m[1] == oldRef)) {
		comment = strings.TrimSpace(comment[len(m[0]):])
	}
	if comment == "" {
		return "[" + ref + "]"
	}
	return "[" + ref + "] " + comment
}

// withTagRef is tags plus change_ref, as a new map (no ref: just a copy).
func withTagRef(tags any, ref string) M {
	out := M{}
	for k, v := range asMap(tags) {
		out[k] = v
	}
	if ref != "" {
		out[ChangeRefKey] = ref
	}
	return out
}

// withMadeTagRef is withMadeTag plus the change_ref tag.
func withMadeTagRef(tags any, ref string) M {
	out := withMadeTag(tags)
	if ref != "" {
		out[ChangeRefKey] = ref
	}
	return out
}

// stampLive writes the made_by tag, the reference and the comment prefix onto a
// create body about to be sent live. With no ref it is exactly the old
// `b["tags"] = withMadeTag(b["tags"])`.
func stampLive(b M, ref string) {
	b["tags"] = withMadeTagRef(b["tags"], ref)
	if ref != "" {
		b["comment"] = stampComment(pyStr(b["comment"]), ref)
	}
}

// stampRefOnly is for objects that carry no made_by tag today (address blocks).
func stampRefOnly(b M, ref string) {
	if ref == "" {
		return
	}
	b["tags"] = withTagRef(b["tags"], ref)
	b["comment"] = stampComment(pyStr(b["comment"]), ref)
}

// stampUpdate adds the reference to an update's fields. An update must not
// replace what is there, so it reads the object and merges: the existing tags
// are kept and the comment gets the prefix. When the object cannot be read it
// returns a refusal and nothing is written.
func (c *Client) stampUpdate(up M, objPath, ref string) (M, int) {
	if ref == "" {
		return nil, 0
	}
	cur, st, err := c.Rest.GetEx(objPath, nil)
	obj := asMap(resultOrSelf(cur))
	if st != 200 || obj == nil {
		msg := "could not read the object to stamp the change reference on it. Nothing was changed"
		if err != nil {
			msg = fmt.Sprintf("%s (%v)", msg, err)
		}
		return M{"ok": false, "error": msg}, statusOr(st, 502)
	}
	mergeStamp(up, obj, ref)
	return nil, 0
}

// mergeStamp adds the reference to update fields given the object as it is now.
// Tags are merged, never replaced: what the object has stays, what the update
// sets wins on a clash, and change_ref is added. The comment keeps the update's
// own text, or the object's when the update leaves it alone.
func mergeStamp(up, obj M, ref string) {
	comment := pyStr(up["comment"])
	if !has(up, "comment") {
		comment = pyStr(obj["comment"])
	}
	up["comment"] = stampCommentOver(comment, ref, pyStr(asMap(obj["tags"])[ChangeRefKey]))
	tags := withTagRef(obj["tags"], "")
	for k, v := range asMap(up["tags"]) {
		tags[k] = v
	}
	tags[ChangeRefKey] = ref
	up["tags"] = tags
}
