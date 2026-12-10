package provision

// CHANGE REFERENCE for the site and block provisioners. The server checks the
// reference (internal/server/changeref.go) and hands it over as the parameter
// change_ref; with none, stampRef returns at once and every body is exactly
// what it was before. The tag name and comment prefix match edit/changeref.go.

import "strings"

// changeRefKey is the tag name and the parameter name.
const changeRefKey = "change_ref"

// StampRef is stampRef for the server's own stream handlers.
func StampRef(body M, ref string) { stampRef(body, ref) }

// stampRef writes the reference onto a create body as the tag change_ref and a
// "[REF] " comment prefix. Existing tags and comment text are kept.
func stampRef(body M, ref string) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return
	}
	tags := M{}
	for k, v := range getMap(body, "tags") {
		tags[k] = v
	}
	tags[changeRefKey] = ref
	body["tags"] = tags
	comment := pyStr(body["comment"])
	if comment == "" {
		body["comment"] = "[" + ref + "]"
	} else {
		body["comment"] = "[" + ref + "] " + comment
	}
}
