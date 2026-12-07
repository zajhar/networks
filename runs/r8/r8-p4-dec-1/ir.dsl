%% R1: Main DC with 2 spines, 1 pair compute leaves, 1 pair border leaves.
%% R2: DR site with 1 leaf pair acting as collapsed core / WAN edge.
%% R3: Internet edge with firewall HA pair and dual ISPs.
%% R4: 100G WAN link connecting Main DC border leaves to DR site leaves.
%% R5: BoM table with Arista models, top risks, and Day-2 operations.
%% PLAN: Top row for Internet and ISPs. Main DC at (0,1), DR site at (1,1) for a clean horizontal DCI.
%% PLAN: Tiers logically flow from External > Security (FWs) > Edge > Spine > Compute > Workloads.
%% PLAN: DR site omits security, spine, and compute leaf tiers, placing its collapsed edge on the 'edge' tier to align with Main DC borders.
%% PLAN: R-series (7280R3) used for WAN/Edge (deep buffer, MACsec), X-series (7060X5/7050X4) for Main DC Spines and Leaves.
%% PLAN: Flow 1 follows North-South internet traffic; Flow 2 shows VM/App replication across the WAN.
title "Small Enterprise Data Centre & DR" sub="Arista EVPN-VXLAN, eBGP underlay, collapsed DR core, dual ISP internet edge"
tiers ext:"External" sec:"Security" edge:"Border / WAN" spine:"Spine" leaf:"Compute Leaf" svc:"Workloads"
site net "Internet & Carriers" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Internet users" user | svc isp1 "ISP 1" internet | svc isp2 "ISP 2" internet
  usr -- isp1 "HTTPS"
  usr -- isp2 "HTTPS"
end
site dc "Main Data Centre" at=0,1 tone=blue
  sec:   pair fwp "Edge Firewalls" firewall
  edge:  pair bl "Border Leaf" 7280R3 badge=MACsec,VOQ
  spine: pair sp "Spine" 7060X5
  leaf:  pair cl "Compute Leaf" 7050X4
  svc:   svc srv "Prod Servers" server x50 | svc san "Storage Array" storage
  fwp == bl "L3 handoff"
  mesh edge -- spine "400G"
  mesh spine -- leaf "eBGP 100G"
  cl == srv "2x25G"
  cl == san "2x100G"
end
site dr "DR Site" at=1,1 tone=teal
  edge: pair drl "Collapsed Edge" 7280R3 badge=MACsec
  svc:  svc srv "Standby Servers" server x20 | svc san "DR Storage" storage
  drl == srv "2x25G"
  drl == san "2x100G"
end
site ops "Management & Automation" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | dev oob "OOB mgmt" 720XP x2
end
net.isp1 -p- dc.fwp "Transit"
net.isp2 -p- dc.fwp "Transit"
dc.bl -w- dr.drl "WAN 100G"
dc.san >> dr.san "Async replication"
ops.cvp .. dc "gNMI"
ops.cvp .. dr "gNMI"
flow web "Internet Inbound" tone=red: net.usr > net.isp1 > dc.fwp > dc.bl > dc.sp > dc.cl > dc.srv
flow repl "App Replication to DR" tone=purple: dc.srv > dc.cl > dc.sp > dc.bl > dr.drl > dr.srv
panel bom "Bill of Materials" table: Role | Model | Qty | Why
  row: Main Spines | 7060X5 | 2 | 400G high radix, low latency
  row: Main Compute Leaves | 7050X4 | 2 | EVPN host connectivity
  row: Border / DR Leaves | 7280R3 | 4 | Deep buffer, MACsec DCI
  row: OOB Management | 720XP | 2 | Out-of-band access
panel risks "Top 3 risks"
  - "Firewall pair is an inline choke point; monitor PPS/throughput capacity" @dc.fwp
  - "Collapsed DR site lacks dedicated spines; caps future expansion" @dr.drl
  - "Shared compute/storage leaf pair; heavy storage incast could impact VM traffic" @dc.cl
panel day2 "Day-2 Operations"
  - "CloudVision for continuous streaming telemetry and topology mapping"
  - "Hitless MLAG upgrades / ISSU across EVPN-VXLAN pairs"
  - "Automated MACsec key rotation on the WAN links"
