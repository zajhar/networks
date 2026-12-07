%% R1: Primary DC with 2 spines and 4 leaves (2 MLAG pairs)
%% R2: Internet edge with a pair of firewalls and dual ISPs
%% R3: Small DR site connected via WAN to a single leaf pair
%% R4: BoM, risks, and Day-2 operations panels
%% PLAN: Top zone 'net' spans 2 columns for ISPs and internet users.
%% PLAN: Primary DC in col 0 with FW at edge tier, Spines (7060X5), and two Leaf pairs (7050X4).
%% PLAN: DR site in col 1 uses only the leaf tier for its single pair (collapsed core).
%% PLAN: WAN connects Primary Spines to DR Leaves; flow shows end-to-end user access.
title "Small Enterprise Network: Single DC & DR" sub="L2/L3 topology, MLAG leaf pairs, Collapsed DR"
tiers ext:"External" edge:"Internet Edge" spine:"Spine" leaf:"Leaf" svc:"Workloads"
site net "Internet & Transit" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Users" user | svc isp1 "ISP 1" internet | svc isp2 "ISP 2" internet
  usr -- isp1 "HTTPS"
  usr -- isp2 "HTTPS"
end
site dc "Primary DC" at=0,1 tone=blue
  edge:  svc fw "Edge Firewalls" firewall badge=HA
  spine: pair sp "Spine" 7060X5
  leaf:  pair l1 "Compute Leaf 1" 7050X4 | pair l2 "Compute Leaf 2" 7050X4
  svc:   svc app1 "App Servers" server x20 | svc app2 "DB Servers" database x10
  fw == sp "2x10G"
  mesh spine -- leaf "2x100G"
  l1 == app1 "2x25G"
  l2 == app2 "2x25G"
end
site dr "DR Site" at=1,1 tone=teal
  leaf:  pair l1 "DR Leaf / Core" 7050X4
  svc:   svc app "DR Standby" server x10
  l1 == app "2x25G"
end
site ops "Management" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | dev oob "OOB mgmt" 720XP x3
end
net.isp1 -p- dc.fw "Transit"
net.isp2 -p- dc.fw "Transit"
dc.sp -w- dr.l1 "WAN 10G"
ops.cvp .. dc "gNMI"
ops.cvp .. dr "gNMI"
flow web "User Access" tone=red: net.usr > net.isp1 > dc.fw > dc.sp > dc.l1 > dc.app1
panel bom "Bill of Materials" table: Role | Model | Qty | Notes
  row: Spine | 7060X5 | 2 | Core routing & aggregation
  row: Compute Leaf | 7050X4 | 4 | Primary DC MLAG pairs
  row: DR Core/Leaf | 7050X4 | 2 | DR site MLAG pair
  row: OOB Mgmt | 720XP | 3 | Out-of-band management
panel risks "Top Risks"
  - "No dedicated border routers; FW handles all internet routing" @dc.fw
  - "Single WAN link between Primary DC and DR site" @dr.l1
panel day2 "Day-2 Operations"
  - "CloudVision for topology visibility and telemetry"
  - "Automated backups and hitless MLAG upgrades"
