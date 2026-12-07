%% R1: One primary data centre with 2 spines and 4 leaves (2 MLAG pairs)
%% R2: Internet edge with a pair of firewalls and two ISPs
%% R3: Small DR site connected via WAN, using a single leaf pair
%% R4: BoM table with Arista models, top risks panel, Day-2 panel
%% PLAN: Top zone for ISPs spanning both columns.
%% PLAN: Primary DC in col 0. FWs in the edge tier, 2x 7060X5 spines, border + compute leaf pairs.
%% PLAN: DR site in col 1. No spines, just one 7280R3 MLAG pair acting as collapsed core / WAN edge.
%% PLAN: Management band at the bottom. Flows map inbound user traffic and DB replication.
title "Small Enterprise: Single DC + DR" sub="Arista EVPN-VXLAN, Collapsed DR, NGFW Internet Edge"
tiers ext:"External" edge:"Internet Edge" spine:"Spine" leaf:"Leaf" svc:"Workloads"
site net "Internet & Carriers" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Users" user | svc isp1 "ISP A" internet | svc isp2 "ISP B" internet
  usr -- isp1 "HTTPS"
  usr -- isp2 "HTTPS"
end
site dc "Primary DC" at=0,1 tone=blue
  edge:  pair fw "Edge NGFW" firewall
  spine: pair sp "Spine" 7060X5
  leaf:  pair bl "Border Leaf" 7280R3 badge=MACsec | pair cl "Compute Leaf" 7050X4
  svc:   [prod "VRF PROD" tone=green: svc web "Web / App" server x12, svc db "Database" database x2]
  fw == bl "2x10G"
  mesh spine -- leaf "100G"
  cl == web "2x25G"
  cl == db "2x25G"
end
site dr "DR Site" at=1,1 tone=teal
  leaf:  pair drl "DR Collapsed Leaf" 7280R3 badge=MACsec
  svc:   svc app "Standby Apps" server x4 | svc drdb "Standby DB" database
  drl == app "2x25G"
  drl == drdb "2x25G"
end
site ops "Management" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | dev oob "OOB mgmt" 720XP x3
end
net.isp1 -p- dc.fw "10G Transit"
net.isp2 -p- dc.fw "10G Transit"
dc.bl -w- dr.drl "WAN MACsec"
dc.db >> dr.drdb "Replication"
ops.cvp .. dc "gNMI"
ops.cvp .. dr "gNMI"
flow web "Web Traffic" tone=red: net.usr > net.isp1 > dc.fw > dc.bl > dc.sp > dc.cl > dc.web
flow rep "DB Replication" tone=purple: dc.db > dc.cl > dc.sp > dc.bl > dr.drl > dr.drdb
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: Spine | 7060X5 | 2 | Core routing, high radix
  row: Border / DR Leaf | 7280R3 | 4 | Deep buffer, MACsec for WAN
  row: Compute Leaf | 7050X4 | 2 | EVPN leaf, 25G host ports
  row: OOB Mgmt | 720XP | 3 | Out-of-band management
panel risks "Top 3 risks"
  - "Collapsed DR site has no dedicated spines; limits expansion" @dr.drl
  - "Stateful NGFW cluster is a traffic choke point" @dc.fw
  - "Single WAN link between sites" @dc.bl
panel day2 "Day-2 operations"
  - "CloudVision for streaming telemetry, topology views, and hitless ISSU"
  - "EVPN-VXLAN macro-segmentation for isolating external from internal routing"
