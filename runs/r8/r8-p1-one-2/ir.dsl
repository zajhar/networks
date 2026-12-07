%% R1: Open Connect PoP with massive north-south video egress
%% R2: Heavy IXP and transit BGP peering
%% R3: Strict separation from AWS control plane via Direct Connect
%% R4: Low-latency E/W fabric for studio media production
%% R5: Platform mapping justifying R-Series (deep buffer) vs X-Series (shallow buffer)
%% R6: Resiliency: eBGP L3LS, EVPN-VXLAN, LACP LAGs, RPKI, graceful shutdown
%% R7: Day-2 Ops: CloudVision, AVD (GitOps), gNMI streaming telemetry
%% R8: BoM table, end-to-end traffic flow, and Top 3 architectural risks
%% PLAN: Internet and AWS Cloud sit in a top zone. The Open Connect PoP (span 2) absorbs egress microbursts and full tables using R-Series 7800R3/7280R3 (VOQ, FlexRoute).
%% PLAN: The OCA leaves use X-Series 7050X4, relying on dense 100G host ports where shallow buffers suffice before hitting the deep-buffer spine.
%% PLAN: Studio Production sits beside the PoP, utilizing a dedicated, ultra-low latency X-Series fabric (7060X5) for east-west media rendering.
%% PLAN: An ops band at the bottom drives CloudVision and telemetry. The traffic flow traces an AWS control request to an OCA, then the video payload out to an ISP.
title "Netflix Open Connect & Studio Architecture" sub="Arista eBGP L3LS, EVPN-VXLAN, R-Series deep buffer egress, AVD GitOps"
tiers ext:"Internet & Cloud" peer:"Peering Edge" spine:"Core / Spine" leaf:"Leaf" svc:"Appliances & Services"
site ext "Internet & AWS Cloud" at=0,0 span=3 kind=zone tone=slate
  ext: svc ixp "IXP Peering" internet | svc isp "Transit ISPs" internet | svc aws "AWS Control Plane" cloud
end
site pop "Open Connect PoP" at=0,1 span=2 tone=blue
  peer: pair pe "Peering Edge" 7800R3 badge=FlexRoute,AlgoMatch
  spine: pair sp "PoP Spine" 7280R3 badge=VOQ,DeepBuf
  leaf: pair ol "OCA Leaf" 7050X4
  svc: [oca "Open Connect" tone=red: svc srv "OCA Cache Nodes" server x40 badge=LACP]
  pe == sp "4x400G"
  mesh spine -- leaf "eBGP 400G"
  ol == srv "2x100G LAG"
end
site stu "Studio Production" at=2,1 tone=purple
  spine: pair ssp "Studio Spine" 7060X5
  leaf: pair sl "Media Leaf" 7050X4
  svc: svc med "Media/Render Nodes" storage x24
  mesh spine -- leaf "EVPN 400G"
  sl == med "2x25G"
end
site ops "Management & Telemetry" at=0,2 span=3 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD GitOps CI/CD" service | svc tel "gNMI / OpenConfig" database
end
ext.ixp -p- pop.pe "BGP Peering"
ext.isp -p- pop.pe "Transit"
ext.aws -w- pop.pe "Direct Connect"
ext.aws -w- stu.ssp "AWS Studio Link"
ops.cvp .. pop "gNMI"
ops.cvp .. stu "gNMI"
flow vid "AWS Ctrl > OCA > ISP" tone=red: ext.aws > pop.pe > pop.sp > pop.ol > pop.srv > pop.ol > pop.sp > pop.pe > ext.isp
panel bom "Arista Hardware BoM" table: Role | Model | Qty | Silicon Justification
  row: Peering Edge | 7800R3 | 2 | R-Series: FlexRoute full internet tables, AlgoMatch ACLs
  row: PoP Spine | 7280R3 | 4 | R-Series: Deep buffer VOQ to absorb massive egress microbursts
  row: OCA Leaf | 7050X4 | 16 | X-Series: Shallow buffer, high radix 100G host density
  row: Studio Spine | 7060X5 | 2 | X-Series: Tomahawk4 ultra-low latency for E/W media
panel risks "Top 3 Risks & Mitigations"
  - "Massive egress microbursts drop video frames (Mitigated by 7280R3 VOQ deep buffers)" @pop.sp
  - "Route leaks during heavy peering churn (Mitigated by RPKI ROV & BGP graceful shutdown)" @pop.pe
  - "AWS control plane failure orphans OCAs (Mitigated by strict Direct Connect VRF isolation)" @ext.aws
panel day2 "Day-2 Operations"
  - "CloudVision streaming telemetry catches egress microbursts and degraded peering paths in real time"
  - "Arista Validated Designs (AVD) with GitOps CI renders strict EVPN/L3LS configs automatically"
  - "Hitless EOS upgrades (Smart System Upgrade) eliminate single points of failure during maintenance"
