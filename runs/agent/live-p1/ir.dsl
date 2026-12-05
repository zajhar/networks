%% R1: Open Connect PoPs with massive N-S egress using deep buffer R-Series for microbursts.
%% R2: Heavy IXP/Transit BGP peering with full routes, RPKI, and graceful shutdown.
%% R3: Strict separation of AWS control plane via Direct Connect.
%% R4: Low-latency east-west studio production fabric using X-Series.
%% R5: Day-2 Ops with CloudVision, AVD (GitOps), and gNMI telemetry.
%% R6: BoM table, end-to-end traffic flow, and top architectural risks/mitigations.
%% PLAN: 3-column macro grid. Row 0 has Internet/IXP (span 2) and AWS (span 1).
%% PLAN: Row 1 has the Open Connect PoP (span 2) featuring massive R-Series buffers (7800R3/7280R3) to handle speed mismatch.
%% PLAN: Row 1 Col 2 houses the Studio fabric using low-latency X-Series (7060X5/7050X4).
%% PLAN: Row 2 management band spans all 3 columns for CloudVision, AVD, and telemetry.
%% PLAN: Flow traces an AWS API call to the OC PoP, which triggers a video stream out to subscribers via IXP.
title "Netflix Architecture: Open Connect & Studio Production" sub="Arista deep-buffer egress, full routing peering, and low-latency E-W studio fabric"
tiers ext:"External" edge:"Peering Edge" spine:"Core / Spine" leaf:"Leaf" svc:"Servers & Services"
site net "Internet & Peering" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Subscribers" user | svc ixp "IXP Peering" internet | svc transit "IP Transit" cloud
  usr -- ixp "Eyeball ISPs"
  usr -- transit "Global"
end
site aws "AWS Cloud" at=2,0 kind=plane tone=amber
  ext: svc cp "Control Plane" cloud
end
site oc "Open Connect PoP" at=0,1 span=2 tone=blue
  edge:  pair pr "Peering Edge" 7800R3 badge=FlexRoute,AlgoMatch | pair dc "AWS DX Edge" 7280R3
  spine: pair sp "PoP Core Spine" 7800R3
  leaf:  pair ocal "OCA Leaf" 7280R3 x16 badge=VOQ,Egress
  svc:   svc oca "Open Connect Appliances" server x320 badge=Flash,NVMe
  pr == sp "4x400G"
  dc == sp "2x100G"
  mesh spine -- leaf "eBGP 400G"
  ocal == oca "LACP 2x100G"
end
site studio "Studio Production" at=2,1 tone=purple
  spine: pair ssp "Media Spine" 7060X5
  leaf:  pair slf "Media Leaf" 7050X4 x6
  svc:   svc edit "Post-Production" server x50 | svc rnd "Render Farm" server x100
  mesh spine -- leaf "eBGP 100G"
  slf == edit "2x25G"
  slf == rnd "2x25G"
end
site ops "Management, Telemetry & Automation" at=0,2 span=3 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD & GitOps" service | svc tel "gNMI Collector" database | dev oob "OOB Mgmt" 720XP x8
end
net.ixp -p- oc.pr "BGP Peering"
net.transit -p- oc.pr "Transit 400G"
aws.cp -w- oc.dc "Direct Connect"
oc.sp -w- studio.ssp "DCI EVPN 400G"
ops.cvp .. oc "gNMI"
ops.cvp .. studio "gNMI"
flow stream "AWS API > Video Delivery" tone=red: aws.cp > oc.dc > oc.sp > oc.ocal > oc.oca > oc.ocal > oc.sp > oc.pr > net.ixp > net.usr
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: Peering Edge | 7800R3 | 4 | Internet tables, FlexRoute
  row: PoP Core / Spine | 7800R3 | 4 | Massive capacity, VOQ routing
  row: OCA Leaf | 7280R3 | 32 | Speed mismatch, egress microbursts
  row: Studio Spine | 7060X5 | 2 | Low latency, shallow buffer
  row: Studio Leaf | 7050X4 | 12 | 25G host access, E-W media
  row: OOB Mgmt | 720XP | 8 | Management network
panel risks "Top 3 risks"
  - "Massive N-S egress microbursts drop frames; mitigated by 7280R3 VOQ deep buffers" @oc.ocal
  - "Global internet route churn & attacks; mitigated by 7800R3 FlexRoute & AlgoMatch" @oc.pr
  - "Spine upgrade outages block video; mitigated by hitless EOS upgrades (ISSU)" @oc.sp
panel day2 "Day-2 operations"
  - "AVD with GitOps CI/CD automates BGP, EVPN, and strict peering policy rendering"
  - "CloudVision catches microbursts & latency via OpenConfig/gNMI streaming telemetry"
  - "RPKI and automated graceful shutdown scripts ensure clean peering maintenance"
panel notes "Design notes"
  - "Strict control plane separation: AWS drives OCA state via Direct Connect, distinct from video egress"
  - "Open Connect runs eBGP L3LS, leveraging LACP LAGs for OCA node resilience"
