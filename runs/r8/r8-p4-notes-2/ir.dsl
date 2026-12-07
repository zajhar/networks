%% R1: Primary DC with spine-leaf topology (2 spines, 4 leaves across 2 MLAG pairs).
%% R2: Internet edge with dual ISPs, border routers, and a firewall HA pair.
%% R3: Small DR site utilizing a collapsed edge/leaf architecture.
%% R4: WAN link connecting the Primary DC and DR site.
%% R5: Inbound customer flow traversing firewalls; E-W storage replication flow traversing WAN.
%% R6: Panels for BoM (Arista models + roles), risks, and Day-2 operations.
%% PLAN: Top macro row for Internet/WAN zones spanning both columns.
%% PLAN: Primary DC in col 0, smaller DR site in col 1. DR leaves spine and leaf tiers empty to demonstrate collapsed roles.
%% PLAN: Primary DC firewalls are sandwiched for North-South Internet flows, while a direct Border-to-Spine link handles WAN/bypass traffic.
%% PLAN: OOB Management band at the bottom spans across both sites to provide out-of-band connectivity.
title "Small Enterprise DC & DR" sub="EVPN-VXLAN, Spine-Leaf, Collapsed DR Site"
tiers ext:"External" edge:"Edge & Security" spine:"Spine" leaf:"Leaf" svc:"Workloads"
site net "Internet & ISPs" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Users" user | svc isp1 "ISP 1" internet | svc isp2 "ISP 2" internet
  usr -- isp1 "HTTPS"
  usr -- isp2 "HTTPS"
end
site dc "Primary DC" at=0,1 tone=blue
  edge:  pair bl "Border router" 7280R3 badge=VOQ,Tables | svc fw "Firewall HA" firewall
  spine: pair sp "Spine" 7060X5
  leaf:  pair cl1 "Compute leaf" 7050X3 | pair cl2 "Storage leaf" 7050X3
  svc:   svc app "Compute hosts" server x40 | svc san "Storage array" storage
  bl == fw "N-S traffic"
  fw == sp "Inside"
  bl == sp "WAN / DCI"
  mesh spine -- leaf "100G"
  cl1 == app "2x25G"
  cl2 == san "2x25G"
end
site dr "DR Site" at=1,1 tone=teal
  edge:  pair bl "Collapsed leaf" 7280R3 badge=VOQ,WAN
  svc:   svc app "DR Compute" server x10 | svc san "DR Storage" storage
  bl == app "2x25G"
  bl == san "2x25G"
end
site ops "Management & OOB" at=0,2 span=2 kind=band tone=amber
  svc: dev oob1 "DC1 OOB" 720XP | dev oob2 "DR OOB" 720XP
end
net.isp1 -p- dc.bl "Transit"
net.isp2 -p- dc.bl "Transit"
dc.bl -w- dr.bl "WAN 10G"
ops.oob1 .. dc "Mgmt"
ops.oob2 .. dr "Mgmt"
flow web "Inbound N-S" tone=red: net.usr > net.isp1 > dc.bl > dc.fw > dc.sp > dc.cl1 > dc.app
flow repl "Storage Replication" tone=purple: dc.san > dc.cl2 > dc.sp > dc.bl > dr.bl > dr.san
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: DC/DR Edge | 7280R3 | 4 | Deep buffer, WAN tables
  row: DC Spine | 7060X5 | 2 | Low latency, 100G radix
  row: DC Leaf | 7050X3 | 4 | 25G ToR, EVPN
  row: OOB Mgmt | 720XP | 2 | Dedicated management
panel risks "Top 2 risks"
  - "DR site relies on a single MLAG pair; dual hardware failure drops site" @dr.bl
  - "Firewall inspection chokes inter-VLAN routing if not scoped strictly to N-S" @dc.fw
panel day2 "Day-2 operations"
  - "Enforce trusted East-West routing at Leaf EVPN Anycast Gateways"
  - "Upgrade DR MLAG peers sequentially to prevent site isolation"
