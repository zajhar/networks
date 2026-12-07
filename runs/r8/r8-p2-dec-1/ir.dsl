%% R1: Support for massive global scale (10M daily uploads, 5M concurrent viewers).
%% R2: 2 Regional DCs + 2 Edge PoPs for ingest and delivery tiering.
%% R3: Separation of upload queues, GPU workers, and object storage.
%% R4: Hardware selection based on role: R-Series (deep buffer) vs X-Series (low latency).
%% R5: Dedicated upload-to-publish flow tracking ingress to storage replication.
%% R6: Dedicated playback flow tracking viewer to origin pull.
%% R7: Network automation, microburst telemetry (LANZ), and hitless upgrades via CloudVision.
%% R8: BoM, Top 3 Risks, and Day-2 Operations panels included.
%% PLAN: Macro grid uses 2 columns. Row 0: Internet (span 2). Row 1: Edge PoPs. Row 2: DCs. Row 3: Management.
%% PLAN: DC uses a 4-tier model (edge, spine, leaf, svc). Edge and Storage use deep buffer R-Series for incast/WAN.
%% PLAN: Compute uses shallow buffer X-Series for low-latency transcoding and API routing.
%% PLAN: Explicit links drawn to seamlessly support the two distinct multi-site application flows.
title "Global Video Delivery Platform" sub="Arista EVPN-VXLAN, R-Series Deep Buffer Storage/Edge, X-Series Compute"
tiers ext:"External" pop:"Edge PoP" edge:"DC Edge" spine:"Spine" leaf:"Leaf" svc:"Services"

site net "Users & Internet" at=0,0 span=2 kind=zone tone=slate
  ext: svc up "Creators" user | svc view "Viewers" user x50 | svc isp "Global Transit" internet
  up -- isp "Uploads"
  view -- isp "Playback"
end

site edge1 "Edge PoP 1" at=0,1 tone=teal
  pop: pair gw "CDN Edge" 7280R3 badge=Deep_Buffer
  svc: svc cache "Cache Nodes" cdn x100
  gw == cache "100G"
end

site edge2 "Edge PoP 2" at=1,1 like=edge1

site dc1 "Regional DC1" at=0,2 tone=blue
  edge: pair be "WAN Edge" 7280R3 badge=FlexRoute
  spine: pair sp "Spine" 7800R3 badge=Incast_Buffer
  leaf: pair cl "Compute Leaf" 7060X5 badge=Low_Latency | pair sl "Storage Leaf" 7280R3 badge=Deep_Buffer
  svc: [ingest "Processing" tone=slate: svc q "Queues" queue, svc gpu "GPU Workers" gpu x500] | [store "Origin" tone=blue: svc obj "Object Storage" storage x200 badge=10PB]
  be == sp "400G"
  mesh spine -- leaf "400G eBGP"
  cl == q "25G"
  cl == gpu "100G"
  sl == obj "400G"
end

site dc2 "Regional DC2" at=1,2 like=dc1

site ops "Management & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "LANZ Telemetry" database | dev oob "OOB Mgmt" 720XP x4
end

net.isp -p- edge1.gw "Transit"
net.isp -p- edge2.gw "Transit"
net.isp -p- dc1.be "Transit"
net.isp -p- dc2.be "Transit"

edge1.gw -w- dc1.be "Origin Pull"
edge2.gw -w- dc2.be "Origin Pull"
dc1.be -w- dc2.be "DCI EVPN 400G"

dc1.obj >> dc2.obj "Bulk Sync"
ops.cvp .. dc1 "gNMI"
ops.cvp .. dc2 "gNMI"

flow upload "Upload to Publish" tone=purple: net.up > net.isp > dc1.be > dc1.sp > dc1.cl > dc1.sp > dc1.sl > dc1.obj > dc2.obj
flow playback "Viewer Playback" tone=green: net.view > net.isp > edge2.gw > dc2.be > dc2.sp > dc2.sl > dc2.obj

panel bom "Bill of Materials (per site)" table: Role | Model | Qty | Rationale
  row: DC Spine | 7800R3 | 2 | Deep buffer for massive storage incast
  row: DC WAN Edge | 7280R3 | 2 | FlexRoute full Internet tables, MACsec
  row: Storage Leaf | 7280R3 | 2 | Deep buffer for object storage bursts
  row: Compute Leaf | 7060X5 | 2 | Shallow buffer, low latency, high radix
  row: Edge PoP CDN | 7280R3 | 2 | Deep buffer for streaming egress
  row: OOB Mgmt | 720XP | 2 | Standard management access

panel risks "Top 3 Risks"
  - "Storage replication latency across DCI limits synchronous sync" @dc1.obj
  - "CDN cache miss storms can overwhelm WAN Edge links" @edge2.gw
  - "Compute rack power density limits GPU scaling" @dc1.gpu

panel day2 "Day-2 Operations"
  - "CloudVision LANZ for microburst / incast visibility"
  - "EVPN-VXLAN hitless upgrades via maintenance mode"
  - "Automated provisioning of VRFs for Ingest vs Delivery isolation"
