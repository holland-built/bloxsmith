package server

import "net/http"

// ipamCloudPlan serves the Network page's "Cloud: planned vs built" card:
// ?space=<ip space id> compares that space's subnets with the discovered cloud
// subnets (dashboard.FetchCloudPlan). Read-only.
func (d *Deps) ipamCloudPlan(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/cloud-plan")
	d.json(w, r, 200, d.dash(r).FetchCloudPlan(r.URL.Query().Get("space")))
}

// ipamCloudPlanSpaces lists the IP spaces to choose the plan from.
func (d *Deps) ipamCloudPlanSpaces(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/ipam/cloud-plan/spaces")
	d.json(w, r, 200, d.dash(r).FetchPlanSpaces())
}
