%% R1: Two Regional Data Centers (RDC) and two Edge PoPs for global distribution and CDN caching.
%% R2: Separate tiers for Edge, DCI/Core, Spine, and specialized Compute vs. Storage Leaves.
%% R3: Distinction between stateless app/transcoding and stateful bulk object storage tiers.
%% R4: End-to-end flow traces for Upload-to-Publish (transcoding) and Viewer-to-Edge (cache miss).
%% R5: Bill of Materials table contrasting R-Series (deep buffer) vs X-Series (low latency).
%% R6: Top 3 risks flagged on specific components, with Day-2 operations explicitly noted.
%% PLAN: Column 0 holds Viewers, PoP1, and RDC1 (Playback path); Column 1 holds Creators, PoP2, and RDC2 (Upload path) for vertical layouts.
%% PLAN: Tiers cascade cleanly: Internet -> PoP Edge -> CDN Cache -> RDC Core -> Spine -> Leaf -> Services.
%% PLAN: Storage leaves utilize 7280R3 to absorb incast; Compute leaves use 7050X4 for high-density 25G.
%% PLAN: Groups internally structure the RDC Services tier into "App & Processing" vs "Object Storage".
title "Global Video Platform" sub="L3LS EVPN-VXLAN, SR-TE WAN, Storage Incast Protection, 10M Daily Uploads"
tiers ext:"Internet" pop:"Edge PoP" cache:"CDN Edge" core:"RDC Core" spine:"Spine" leaf:"Leaf" svc:"Services"
site net "Internet & Users" at=0,0 span=2 kind=zone tone=slate
  ext: svc viewer "5M Viewers" user x5000000 | svc creator "Content Creators" user
end
site pop1 "Edge PoP 1 (US)" at=0,1 tone=blue
  pop: pair pe "Edge Peering" 7280R3A badge=AlgoMatch,VOQ
  cache: svc cdn "CDN Cache Nodes" service x20
  pe == cdn "100G"
end
site pop2 "Edge PoP 2 (EU)" at=1,1 like=pop1
site rdc1 "Regional DC 1" at=0,2 tone=neutral
  core: pair dcicore "DCI & Core" 7800R3 badge=VOQ,SR-TE
  spine: pair sp "Spine" 7060X5
  leaf: pair cleaf "Compute Leaf" 7050X4 | pair sleaf "Storage Leaf" 7280R3 badge=VOQ
  svc: [app "App & Processing" tone=blue cols=2: svc up "Upload API" service, svc q "Message Queue" queue, svc gpu "Transcoding GPU" gpu, svc meta "Metadata API" database] | [stor "Object Storage" tone=green cols=2: svc origin "Origin Server" server, svc bulk "Bulk Object Store" storage badge=Exabytes]
  dcicore == sp "4x400G"
  mesh spine -- leaf "eBGP 400G"
  cleaf == up "25G"
  cleaf == q "25G"
  cleaf == gpu "100G"
  cleaf == meta "25G"
  sleaf == origin "100G"
  sleaf == bulk "100G"
end
site rdc2 "Regional DC 2" at=1,2 like=rdc1
site ops "Management & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | dev oob "OOB Mgmt" 720XP x4
end
net.viewer -p- pop1.pe "HTTPS Playback"
net.creator -p- pop2.pe "HTTPS Upload"
pop1.pe -w- rdc1.dcicore "WAN EVPN"
pop2.pe -w- rdc2.dcicore "WAN EVPN"
rdc1.dcicore -w- rdc2.dcicore "DCI SR-TE"
rdc1.bulk >> rdc2.bulk "Sync Replication"
ops.cvp .. rdc1 "gNMI / LANZ"
ops.cvp .. rdc2 "gNMI / LANZ"
ops.cvp .. pop1 "gNMI"
flow playback "Viewer Playback (Cache Miss)" tone=blue: net.viewer > pop1.pe > pop1.cdn > pop1.pe > rdc1.dcicore > rdc1.sp > rdc1.sleaf > rdc1.origin
flow upload "Upload & Transcode Pipeline" tone=red: net.creator > pop2.pe > rdc2.dcicore > rdc2.sp > rdc2.cleaf > rdc2.up > rdc2.cleaf > rdc2.gpu > rdc2.cleaf > rdc2.sp > rdc2.sleaf > rdc2.bulk
panel bom "Hardware Justification (BoM)" table: Role | Model | Qty | Justification
  row: Edge Peering | 7280R3A | 8 | R-Series VOQ prevents drops to slow eyeball WAN
  row: DCI & Core | 7800R3 | 4 | R-Series deep buffers absorb replication bursts
  row: DC Spine | 7060X5 | 8 | X-Series Tomahawk4 for ultra-low latency & radix
  row: Storage Leaf | 7280R3 | 16 | R-Series VOQ absorbs CDN many-to-one read incast
  row: Compute Leaf | 7050X4 | 48 | X-Series cost-effective 25G density for microservices
  row: OOB Mgmt | 720XP | 4 | Management
panel risks "Top 3 Architectural Risks"
  - "Storage Incast Collapse from concurrent cache-misses overwhelming leaves" @rdc1.sleaf
  - "Volumetric Edge DDoS attacks exhausting peering transit capacity" @pop1.pe
  - "Uncapped background replication starving transactional metadata flows" @rdc1.dcicore
panel day2 "Day-2 Operations & Visibility"
  - "Arista LANZ tracking real-time queue depths on edge and storage tiers"
  - "Hardware AlgoMatch ACLs on peering nodes synced with BGP Flowspec"
  - "CloudVision for continuous integration, hitless rollouts, and gNMI telemetry"
