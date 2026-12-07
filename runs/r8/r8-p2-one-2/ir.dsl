%% R1: Two regional data centres (primary + secondary) with DCI.
%% R2: Two representative edge PoPs for CDN delivery.
%% R3: Separate roles for ingress, transcoding (GPU), metadata, object storage, and CDN edge.
%% R4: Explicit R-Series vs X-Series hardware selection based on buffer and latency requirements.
%% R5: End-to-end flows for upload-to-publish, viewer playback, and origin cache misses.
%% R6: Panels for BoM, risks, Day-2 operations, and design notes.
%% PLAN: Internet and user zone spans the top row to act as a global source/sink.
%% PLAN: Edge PoPs sit in row 1, directly above their corresponding regional DCs in row 2, giving straight vertical backhaul links.
%% PLAN: DCs segregate workloads into App (X-series), GPU (X-series), and Storage (R-series) leaves to align hardware strengths.
%% PLAN: Global management band spans the bottom row to collect telemetry from all sites.
title "Global Video Platform: Edge & Regional DC Architecture" sub="Arista L3LS, EVPN-VXLAN, VOQ vs Shallow Buffer Workload Segregation"
tiers ext:"External" edge:"Peering & WAN" spine:"Spine" leaf:"Leaf" svc:"Services"
site net "Global Users & Transit" at=0,0 span=2 kind=zone tone=slate
  ext: svc up "Uploaders" user | svc view "Viewers" user | svc isp "Global Transit & ISPs" internet
  up -- isp "HTTPS"
  view -- isp "HTTPS"
end
site pop1 "Edge PoP 1 (Americas)" at=0,1 tone=teal
  edge: pair p1r "PoP Router" 7280R3 badge=Peering,CDN
  svc:  svc cdn1 "CDN Cache Nodes" server x40
  p1r == cdn1 "2x100G"
end
site pop2 "Edge PoP 2 (EMEA)" at=1,1 like=pop1
site dc1 "Regional DC 1" at=0,2 tone=blue
  edge:  pair dce "Border Leaf" 7280R3 badge=Deep_Buffer
  spine: pair sp "Spine" 7060X5 badge=High_Radix
  leaf:  pair cl "App Leaf" 7050X4 | pair tl "GPU Leaf" 7060X5 | pair sl "Storage Leaf" 7280R3 badge=VOQ
  svc:   [app "App & Metadata" tone=purple: svc api "Ingress API" service, svc q "Processing Queues" queue] | [gpu "Transcoding" tone=amber: svc work "GPU Workers" gpu x80] | [stor "Storage & Origin" tone=slate: svc obj "Object Store" storage badge=Exabyte, svc orig "Origin Delivery" server]
  dce == sp "2x400G"
  mesh spine -- leaf "eBGP 2x400G"
  cl == api "2x25G"
  cl == q "2x25G"
  tl == work "2x100G RoCE"
  sl == obj "2x100G"
  sl == orig "2x100G"
end
site dc2 "Regional DC 2" at=1,2 like=dc1
site ops "Global Management" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "Telemetry" database | dev oob "OOB Mgmt" 720XP x4
end
net.isp -p- pop1.p1r "Transit"
net.isp -p- pop2.p1r "Transit"
net.isp -p- dc1.dce "Direct Upload"
net.isp -p- dc2.dce "Direct Upload"
pop1.p1r -w- dc1.dce "Backhaul"
pop2.p1r -w- dc2.dce "Backhaul"
dc1.dce -w- dc2.dce "DCI 4x400G"
dc1.obj >> dc2.obj "Async Repl"
ops.cvp .. dc1 "gNMI"
ops.cvp .. dc2 "gNMI"
ops.cvp .. pop1 "gNMI"
flow up "Upload to API" tone=purple: net.up > net.isp > dc1.dce > dc1.sp > dc1.cl > dc1.api
flow play "Viewer Playback" tone=green: net.view > net.isp > pop1.p1r > pop1.cdn1
flow miss "Cache Miss Fetch" tone=amber: pop1.cdn1 > pop1.p1r > dc1.dce > dc1.sp > dc1.sl > dc1.orig
panel bom "Hardware Roles & Bill of Materials" table: Role | Model | Qty | Justification
  row: PoP Edge / CDN | 7280R3 | 4 | Deep buffer for streaming egress
  row: DC Border / WAN | 7280R3 | 4 | Internet routing, deep buffer MACsec
  row: DC Spine | 7060X5 | 4 | 400G high radix, low latency X-Series
  row: App / Compute Leaf | 7050X4 | 4 | Low latency X-Series for app/metadata
  row: GPU Leaf | 7060X5 | 4 | High throughput low latency RoCE
  row: Storage / Origin | 7280R3 | 4 | R-Series VOQ absorbs incast & bulk
  row: OOB Management | 720XP | 4 | Copper access for out-of-band
panel risks "Top 3 Risks"
  - "Asynchronous storage replication across WAN limits RPO" @dc1.obj
  - "Transcoding incast traffic could overwhelm spine uplinks if unbalanced" @dc1.tl
  - "Edge PoP cache miss bursts require massive DCI bandwidth" @pop1.cdn1
panel day2 "Day-2 Operations"
  - "CloudVision for hitless MLAG upgrades and automated rollback"
  - "gNMI streaming telemetry (LANZ) for microburst detection on GPU/Storage leaves"
  - "AVD-driven CI/CD rendering for BGP EVPN-VXLAN and QoS policies"
panel notes "Design Decisions"
  - "R-Series used for external facing and storage roles (VOQ prevents drops on speed mismatches)."
  - "X-Series chosen for spines and GPU fabric (shallow buffer, ultra-low latency)."
  - "Separate leaves for distinct workloads to isolate latency-sensitive API traffic from bulk video transfer."
