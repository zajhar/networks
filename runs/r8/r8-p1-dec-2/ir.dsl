%% R1: Open Connect PoP with deep-buffer R-Series to absorb massive N/S egress microbursts and speed mismatches
%% R2: Heavy BGP peering edge with FlexRoute full internet tables, RPKI, and graceful shutdown
%% R3: Low-latency E/W EVPN fabric for Studio Production using shallow-buffer X-Series
%% R4: Strict separation from the AWS control plane via Direct Connect to the PoP core
%% R5: Day-2 Ops powered by CloudVision, AVD GitOps automation, and gNMI streaming telemetry
%% R6: BoM table, Top 3 Risks with mitigations, and detailed E2E traffic flows (AWS to OCA, OCA to Users)
%% PLAN: Two top-level external zones: Internet (left) and AWS Region (right). 
%% PLAN: Two main sites below: Open Connect PoP (left, matching Internet for straight N/S flows) and Studio Production (right).
%% PLAN: PoP uses R-Series (7280R3A/7800R3) for deep buffers and routing scale; Studio uses X-Series (7060X5/7050X4) for low latency.
%% PLAN: Bottom band for CloudVision Ops. End-to-end flows clearly map AWS manifest delivery and massive video egress.
title "Netflix Edge: Open Connect PoP & Studio Production" sub="Arista deep-buffer L3LS for video egress, X-Series EVPN for Studio, AVD/CVP ops"
tiers ext:"External" peer:"Peering Edge" core:"Core / Spine" leaf:"Leaf" svc:"Workloads & Ops"
site net "Global Internet" at=0,0 kind=zone tone=slate
  ext: svc users "End Users" user | svc ixp "Global IXPs" internet | svc transit "Transit ISPs" internet
  users -- ixp "Internet"
  users -- transit "Internet"
end
site aws "AWS Cloud" at=1,0 kind=plane tone=amber
  ext: svc reg "AWS Region" cloud | svc dx "Direct Connect" service
  reg -- dx "Private VIF"
end
site pop "Open Connect PoP" at=0,1 tone=blue
  peer: pair pe "Peering Edge" 7280R3A badge=FlexRoute,RPKI
  core: pair pc "PoP Core" 7800R3
  leaf: pair ocal "OCA Storage Leaf" 7280R3 x2 badge=DeepBuffer
  svc:  svc oca "Open Connect Nodes" storage x40 badge=LACP
  pe == pc "400G eBGP"
  pc == ocal "100G eBGP"
  ocal == oca "4x25G LAG"
end
site std "Studio Production" at=1,1 tone=purple
  core: pair sp "Studio Spine" 7060X5
  leaf: pair ml "Media Leaf" 7050X4 x2
  svc:  svc media "Media Workstations" server x80
  sp == ml "400G EVPN"
  ml == media "25G"
end
site ops "Management & Telemetry" at=0,2 span=2 kind=band tone=slate
  svc: svc cvp "CloudVision" controller | svc avd "AVD / GitOps" service | svc tel "OpenConfig / gNMI" database
end
net.ixp -p- pop.pe "400G eBGP"
net.transit -p- pop.pe "400G eBGP"
aws.dx -w- pop.pc "100G eBGP"
ops.cvp .. pop "gNMI"
ops.cvp .. std "gNMI"
flow ctrl "AWS Manifest Request" tone=amber: aws.reg > aws.dx > pop.pc > pop.ocal > pop.oca
flow vid "Massive Video Egress" tone=blue: pop.oca > pop.ocal > pop.pc > pop.pe > net.ixp > net.users
panel bom "Bill of Materials" table: Role | Model | Qty | Why
  row: Peering Edge | 7280R3A | 2 | FlexRoute full tables, AlgoMatch
  row: PoP Core | 7800R3 | 2 | Modular, VOQ for egress microbursts
  row: OCA Leaf | 7280R3 | 4 | Deep buffers for 400G to 25G step-down
  row: Studio Spine | 7060X5 | 2 | Shallow buffer, low latency 400G E/W
  row: Media Leaf | 7050X4 | 4 | High-radix EVPN-VXLAN access
panel risks "Top 3 Architectural Risks & Mitigations"
  - "Egress microbursts dropping video frames: Mitigated by 7800R3 VOQ deep buffers" @pop.pc
  - "400G core to 25G node speed mismatch: Mitigated by 7280R3 buffers & OCA LACP" @pop.ocal
  - "BGP peering flaps disrupting routes: Mitigated by EOS graceful shutdown & RPKI" @pop.pe
panel day2 "Day-2 Operations"
  - "CloudVision streaming telemetry catches microbursts and degraded paths via gNMI in real-time"
  - "Arista Validated Designs (AVD) using GitOps CI/CD to safely deploy eBGP and EVPN configurations"
  - "Hitless EOS upgrades eliminate single points of failure without impacting active video streams"
