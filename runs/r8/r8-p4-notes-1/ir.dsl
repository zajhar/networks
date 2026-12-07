%% R1: Primary DC with 2 spines, 2 border leaves (MLAG pair), and 2 compute leaves (MLAG pair).
%% R2: Pair of firewalls at the internet edge attached to the primary DC border leaves.
%% R3: Dual ISPs providing internet connectivity.
%% R4: Small DR site with a single collapsed leaf/border pair connected over a WAN link.
%% R5: BoM table with role, model, and quantity; top risks, and design notes.
%% PLAN: Canvas: Internet zone on top, DC1 and DR side-by-side in row 1, OOB management band at the bottom.
%% PLAN: DC1 uses standard tiers: edge (7280R3 with adjacent FW), spine (7060X5), leaf (7050X3), workloads (svc).
%% PLAN: DR site collapses edge and leaf into a single 7280R3 tier aligned with DC1's edge for a straight WAN link.
%% PLAN: Flows: N-S user traffic bounces from border to FW before hitting the spine. E-W replication goes over WAN.
title "Small Enterprise: DC & DR" sub="L3LS, EVPN-VXLAN, eBGP underlay, collapsed DR site"
tiers ext:"External" edge:"Border / WAN" spine:"Spine" leaf:"Leaf" svc:"Services & Workloads"
site net "Internet & Carriers" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Users" user | svc isp "Dual ISP" internet
  usr -- isp "HTTPS"
end
site dc1 "Primary DC" at=0,1 tone=blue
  edge:  svc fw "NGFW Pair" firewall | pair bl "Border Leaf" 7280R3 badge=VOQ,FlexRoute
  spine: pair sp "Spine" 7060X5
  leaf:  pair cl "Compute Leaf" 7050X3
  svc:   svc app "App Servers" server x50
  bl == fw "Trunk"
  bl == sp "100G"
  mesh spine -- leaf "100G"
  cl == app "2x25G"
end
site dr "DR Site" at=1,1 tone=teal
  edge: pair cl "Collapsed Leaf" 7280R3 badge=VOQ
  svc:  svc app "DR Servers" server x15
  cl == app "2x25G"
end
site ops "Out-of-Band Management" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | dev oob1 "DC1 OOB" 720XP | dev oob2 "DR OOB" 720XP
end
net.isp -p- dc1.bl "Transit"
dc1.bl -w- dr.cl "WAN 100G"
ops.cvp .. dc1 "gNMI"
ops.cvp .. dr "gNMI"
flow ns "User to App" tone=blue: net.usr > net.isp > dc1.bl > dc1.fw > dc1.bl > dc1.sp > dc1.cl > dc1.app
flow ew "DR Replication" tone=purple: dc1.app > dc1.cl > dc1.sp > dc1.bl > dr.cl > dr.app
panel bom "Bill of Materials" table: Site | Role | Model | Qty
  row: DC1 | Border Leaf | 7280R3 | 2
  row: DC1 | Spine | 7060X5 | 2
  row: DC1 | Compute Leaf | 7050X3 | 2
  row: DR | Collapsed Leaf | 7280R3 | 2
  row: Global | OOB Mgmt | 720XP | 2
panel risks "Top 2 Risks & Mitigations"
  - "WAN link oversubscription during bulk DR backups; apply strict QoS" @dr.cl
  - "Firewalls can become a choke point if East-West internal traffic hits them" @dc1.fw
panel notes "Design Notes"
  - "7280R3 VOQ architecture at WAN edges natively absorbs 100G to 10G/100G speed mismatches"
  - "EVPN distributed Anycast gateway ensures internal VLAN-to-VLAN traffic stays off the firewall"
  - "eBGP underlay assigns a private AS to every spine and leaf pair for rapid convergence"
