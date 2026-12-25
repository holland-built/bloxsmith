package dashboard

import (
	"reflect"
	"testing"
)

func TestNeverAddLeavesOutTheSiteAndAnythingItCovers(t *testing.T) {
	keep, left := NeverAdd(
		[]string{"google.com", "www.facebook.com", "facebook.com.au", "apple.com", "maps.apple.com"},
		[]string{"www.google.com", "Facebook.com."})
	// google.com would cover www.google.com; www.facebook.com is under facebook.com;
	// facebook.com.au is a different site.
	if !reflect.DeepEqual(keep, []string{"facebook.com.au", "apple.com", "maps.apple.com"}) ||
		!reflect.DeepEqual(left, []string{"google.com", "www.facebook.com"}) {
		t.Fatalf("keep %v left %v", keep, left)
	}
}
