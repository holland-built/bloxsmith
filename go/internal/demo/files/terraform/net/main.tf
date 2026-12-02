# The demo network in Infoblox: the signed-in person's own IP space and the
# subnet on the Proxmox demo bridge.
variable "subnet"  { type = string }  # e.g. 10.99.0.0
variable "cidr"    { type = number }  # e.g. 24
variable "gateway" { type = string }  # e.g. 10.99.0.1, on the Proxmox demo bridge
# bloxsmith-demo-<login> for a new space. A space this state already holds is
# passed its own current name, so it is never renamed.
variable "space_name" { type = string }
# The person's space when it is already there (made by Set up demo data on
# Automate). Empty means this folder makes the space and keeps it.
variable "space_id" {
  type    = string
  default = ""
}
# The signed-in person's email, so a new space carries the same owner tag Set
# up demo data gives its own and is never taken for someone else's.
variable "space_owner" {
  type    = string
  default = ""
}

resource "bloxone_ipam_ip_space" "demo" {
  count   = var.space_id == "" ? 1 : 0
  name    = var.space_name
  comment = "Bloxsmith demo network. Safe to delete when no demo is running."
  tags    = { managed_by = "bloxsmith", bloxsmith_demo_owner = var.space_owner }
  # A space made before owner tags keeps its tags; another person building
  # here never retags it as theirs.
  lifecycle {
    ignore_changes = [tags]
  }
}
# Older copies made one space without count; keep managing it, not a new one.
moved {
  from = bloxone_ipam_ip_space.demo
  to   = bloxone_ipam_ip_space.demo[0]
}
locals {
  space_id = var.space_id != "" ? var.space_id : bloxone_ipam_ip_space.demo[0].id
}
resource "bloxone_ipam_subnet" "demo" {
  space   = local.space_id
  address = var.subnet
  cidr    = var.cidr
  comment = "Bloxsmith demo network. The gateway is the Proxmox demo bridge."
  tags    = { managed_by = "bloxsmith" }
}
# The gateway is the Proxmox bridge; reserve it so next-free never hands it out.
resource "bloxone_ipam_address" "gateway" {
  address = var.gateway
  space   = local.space_id
  names   = [{ name = "proxmox-demo-gateway", type = "user" }]
  tags    = { managed_by = "bloxsmith" }
  depends_on = [bloxone_ipam_subnet.demo]
}
output "space_id"  { value = local.space_id }
output "subnet_id" { value = bloxone_ipam_subnet.demo.id }
