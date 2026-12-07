%% R1: Split-plane architecture separating AWS control/signaling from Open Connect data egress
%% R2: Heavy IXP and transit BGP peering at the edge with strict RPKI and graceful shutdown
%% R3: Low-latency east-west EVPN-VXLAN fabric for studio media production
%% R4: Deep-buffer VOQ R-Series for peering/egress microbursts vs shallow-buffer X-Series for studio
%% R5: BoM table, end-to-end traffic flows, top risks, and Day-2 operations with CloudVision
%% PLAN: Top zone holds AWS control plane and public Internet (ISPs/IXPs).
%% PLAN: Main tier splits into Open Connect PoP (left) and Studio Production (right).
%% PLAN: OC PoP uses R-Series (7800R3/7280R3) to absorb massive video egress and full routing tables.
%% PLAN: Studio uses X-Series (7060X5/7050X4) for ultra-low latency media workflows.
%% PLAN: Two flows demonstrate the split plane: AWS control signaling vs the actual OCA video egress path.
title "Global Video Delivery & Studio Production" sub="Arista L3LS, EVPN-VXLAN, SR-MPLS, VOQ deep buffers for Open Connect"
tiers ext:"Cloud & Internet" edge:"Edge & Peering" spine:"Spine / Core" leaf:"Leaf" svc:"Services"
site net "Internet & Cloud Control" at=0,0 span=2 kind=zone tone=slate
  ext: svc user "End Users" user | svc isp "Transit ISPs" internet | svc ixp "Global IXPs" internet | svc aws "AWS Region" cloud
  user -- isp "Last Mile"
  isp -- ixp "Public Peering"
end
site oc "Open Connect PoP" at=0,1 tone=blue
  edge:  pair pe "Peering Edge" 7800R3 badge=FlexRoute,RPKI | pair dx "DX Edge" 7280R3 badge=MACsec
  spine: pair cr "Core Spine" 7800R3 badge=VOQ
  leaf:  pair ol "OCA Leaf" 7280R3 badge=VOQ,DeepBuffer
  svc:   svc oca "Open Connect Node" storage x400
  pe == cr "SR-MPLS 400G"
  dx == cr "eBGP 100G"
  cr == ol "400G ECMP"
  ol == oca "LACP LAGs"
end
site studio "Studio Production" at=1,1 tone=purple
  spine: pair ms "Media Spine" 7060X5 badge=Tomahawk4
  leaf:  pair ml "Media Leaf" 7050X4 badge=Trident4
  svc:   [prod "EVPN-VXLAN Fabric" tone=slate: svc ws "Workstations" user x50, svc rnd "Render Farm" server x200]
  ms == ml "eBGP 100G"
  ml -- ws "25G Access"
  ml == rnd "100G Access"
end
site ops "Telemetry & Automation" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD / GitOps" service | svc tel "gNMI Telemetry" database | dev oob "OOB Mgmt" 720XP x6
end
net.aws -p- oc.dx "Direct Connect"
net.isp -p- oc.pe "Transit BGP"
net.ixp -p- oc.pe "IXP Peering"
oc.cr -w- studio.ms "DCI 400G"
ops.cvp .. oc "gNMI"
ops.cvp .. studio "gNMI"
flow ctrl "AWS Control Signal" tone=purple: net.aws > oc.dx > oc.cr > oc.ol > oc.oca
flow vid "OCA Video Egress" tone=red: oc.oca > oc.ol > oc.cr > oc.pe > net.isp > net.user
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: Peering & Core | 7800R3 | 4 | FlexRoute, AlgoMatch, VOQ
  row: OCA & DX Leaf | 7280R3 | 8 | Deep buffer VOQ for incast
  row: Media Spine | 7060X5 | 2 | Tomahawk4 ultra-low latency
  row: Media Leaf | 7050X4 | 4 | Trident4 studio access
  row: OOB Mgmt | 720XP | 6 | Out-of-band telemetry
panel risks "Top 3 risks"
  - "Egress microbursts and speed mismatches cause dropped video frames" @oc.ol
  - "Peering route leaks impact global video availability" @oc.pe
  - "Human error when configuring massive OCA leaf scale" @ops.avd
panel day2 "Day-2 operations"
  - "Arista Smart System Upgrade (SSU) isolates nodes for hitless EOS upgrades"
  - "AVD + GitOps pipelines render and push declarative configurations to CloudVision"
  - "gNMI / OpenConfig streaming telemetry monitors real-time VOQ drops and optical health"
