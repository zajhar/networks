%% R1: Two regional DCs (RDC1, RDC2) and two representative edge PoPs (PoP1, PoP2).
%% R2: Separation of latency-sensitive compute/metadata from bulk video storage delivery.
%% R3: End-to-end flows mapped for Upload-to-Publish and Viewer Playback (cache miss).
%% R4: Hardware selection matching buffering needs (R-Series for storage/edge, X-Series for compute).
%% R5: Panels for BoM, top risks, and Day-2 telemetry/automation operations.
%% PLAN: 4-column layout: PoP1 (0), RDC1 (1), RDC2 (2), PoP2 (3) to logically distribute Edge and Core.
%% PLAN: Spanning Internet zone on top (row 0), spanning Ops band at bottom (row 2).
%% PLAN: Flow 1 (Upload): User -> PoP1 -> RDC1 Spine -> Compute Leaf -> Queue API.
%% PLAN: Flow 2 (Playback): Viewer -> PoP2 -> CDN -> (miss) -> PoP2 Edge -> RDC2 Spine -> Storage Leaf -> Origin.
title "Video Delivery Platform" sub="Arista hybrid deep-buffer (R) & low-latency (X) L3LS architecture"
tiers ext:"Internet" pop:"Edge PoP" spine:"RDC Spine" leaf:"RDC Leaf" svc:"Workloads"
site net "Global Internet" at=0,0 span=4 kind=zone tone=slate
  ext: svc up "Uploaders" user x10000000 | svc view "Viewers" user x5000000
end
site pop1 "Edge PoP 1" at=0,1 tone=blue
  pop: pair pe "Edge & CDN Leaf" 7280R3
  svc: svc cdn "CDN Cache" cdn x40
  pe == cdn "4x25G"
end
site rdc1 "Regional DC 1" at=1,1 tone=slate
  spine: pair sp "Spine" 7800R3
  leaf:  pair cl "Compute Leaf" 7050X4 | pair sl "Storage Leaf" 7280R3
  svc:   [cp "Processing VRF" tone=blue: svc api "Queues/API" queue, svc gpu "Transcoders" gpu x80] | [st "Storage VRF" tone=green: svc orig "Origin Servers" server, svc obj "Object Store" storage badge=100PB]
  mesh spine -- leaf "eBGP 400G"
  cl == api "2x25G"
  cl == gpu "2x100G"
  sl == orig "2x100G"
  sl == obj "2x400G"
end
site rdc2 "Regional DC 2" at=2,1 like=rdc1
site pop2 "Edge PoP 2" at=3,1 like=pop1
site ops "Management & Automation" at=0,2 span=4 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "Telemetry" database | dev oob "OOB Mgmt" 720XP x4
end
net.up -- pop1.pe "HTTPS"
net.view -- pop1.pe "HTTPS"
net.view -- pop2.pe "HTTPS"
pop1.pe -w- rdc1.sp "WAN 100G"
pop2.pe -w- rdc2.sp "WAN 100G"
rdc1.sp -w- rdc2.sp "DCI EVPN 400G"
rdc1.obj >> rdc2.obj "Sync Replication"
ops.cvp .. rdc1 "gNMI"
ops.cvp .. pop1 "gNMI"
flow upload "Upload-to-Publish" tone=purple: net.up > pop1.pe > rdc1.sp > rdc1.cl > rdc1.api
flow play "Viewer Playback (Miss)" tone=teal: net.view > pop2.pe > pop2.cdn > pop2.pe > rdc2.sp > rdc2.sl > rdc2.orig
panel bom "Platform Bill of Materials" table: Role | Model | Qty | Justification
  row: PoP Edge/CDN | 7280R3 | 4 | Deep buffer for streaming egress bursts
  row: RDC Spine | 7800R3 | 4 | Heavy DCI routing, VOQ mixing compute/storage
  row: Compute Leaf | 7050X4 | 4 | Low latency, high radix for GPU/metadata RPC
  row: Storage Leaf | 7280R3 | 4 | Deep buffer incast absorption for bulk video
  row: OOB Mgmt | 720XP | 8 | Top-of-rack management
panel risks "Top 3 Architectural Risks"
  - "GPU transcoder microbursts rely heavily on X-Series buffer sizing" @rdc1.gpu
  - "WAN partition isolates regional Edge CDN from Origin cache fills" @pop1.pe
  - "Heavy multi-site object storage replication saturates DCI links" @rdc1.sp
panel day2 "Day-2 Operations & Telemetry"
  - "CloudVision streaming telemetry exposes buffer queue depths to monitor storage incast."
  - "AVD (Arista Validated Design) automates EVPN-VXLAN segmentation between Processing and Storage VRFs."
  - "Smart System Upgrade (SSU) ensures hitless maintenance for uninterrupted Edge video delivery."
