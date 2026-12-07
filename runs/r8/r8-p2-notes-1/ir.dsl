%% R1: Two regional Data Centers and two Edge PoPs with Anycast internet peering.
%% R2: Separation of latency-sensitive GPU/App tiers (X-Series) and bulk storage/WAN tiers (R-Series).
%% R3: Upload-to-publish flow explicitly tracking user upload, GPU transcoding, and storage write.
%% R4: Viewer-to-edge playback flow tracking edge caching and origin pull.
%% R5: Out-of-band management band with CloudVision automation and telemetry.
%% R6: Network BoM table, Top 3 Risks panel, and Design Notes covering congestion/failure containment.
%% PLAN: 4-row macro grid. Row 0: Global Internet (span=2). Row 1: Edge PoPs side-by-side. 
%% PLAN: Row 2: Regional DCs side-by-side (mirrored with like=). Row 3: Ops/Management band.
%% PLAN: Edge tier uses 7280R3A (Internet routing + buffer). DC Spines use 7800R3 (VOQ for bulk flows).
%% PLAN: DC Leaves split into 7060X5 for compute/GPU and 7280R3 for Storage origin to absorb incast.
%% PLAN: Explicit EVPN-VXLAN VRF segmentation groups represented via colored service boxes.
title "Global Video Platform Network" sub="Anycast Edge CDN, EVPN-VXLAN, R-Series Storage/WAN, X-Series Compute"
tiers ext:"Internet" pop:"Edge PoP" spine:"Spine & DCI" leaf:"Leaf" svc:"Workloads"
site inet "Global Internet" at=0,0 span=2 kind=zone tone=slate
  ext: svc up "Upload Users" user | svc view "Viewers" user
end
site pop1 "Edge PoP 1 (Anycast)" at=0,1 tone=teal
  pop: pair rtr "Edge Router" 7280R3A badge=FlexRoute
  svc: svc edge "CDN Cache" cdn x40
  rtr == edge "100G"
end
site pop2 "Edge PoP 2 (Anycast)" at=1,1 like=pop1
site dc1 "Regional DC 1" at=0,2 tone=blue
  spine: pair sp "Spine / DCI" 7800R3 badge=VOQ,Large_Routing
  leaf: pair gpu_l "App/GPU Leaf" 7060X5 | pair stg_l "Storage Leaf" 7280R3 badge=Deep_Buffer
  svc: [app "VRF App-Meta (X-Series)" tone=purple: svc api "API/Queue" service x20, svc gpu "Transcoder" gpu x500] | [stg "VRF Storage-Origin (R-Series)" tone=amber: svc db "Meta DB" database, svc obj "Origin Store" storage badge=Exabyte]
  mesh spine -- leaf "eBGP 400G"
  gpu_l == api "25G"
  gpu_l == gpu "100G"
  stg_l == db "100G"
  stg_l == obj "400G"
end
site dc2 "Regional DC 2" at=1,2 like=dc1
site ops "Management & Automation" at=0,3 span=2 kind=band tone=slate
  svc: svc cvp "CloudVision" controller | dev oob "OOB Mgmt" 720XP x8
end
inet.up -- pop1.rtr "Upload Ingress"
inet.view -- pop2.rtr "Stream Request"
pop1.rtr -w- dc1.sp "WAN 2x400G"
pop2.rtr -w- dc2.sp "WAN 2x400G"
dc1.sp -w- dc2.sp "DCI 4x400G"
dc1.obj >> dc2.obj "Sync Replication"
ops.cvp .. dc1 "Telemetry"
ops.cvp .. dc2 "Telemetry"
ops.cvp .. pop1 "Telemetry"
flow up "Upload & Publish" tone=purple: inet.up > pop1.rtr > dc1.sp > dc1.gpu_l > dc1.gpu > dc1.gpu_l > dc1.sp > dc1.stg_l > dc1.obj
flow play "Viewer Playback (Miss)" tone=blue: inet.view > pop2.rtr > dc2.sp > dc2.stg_l > dc2.obj
panel bom "Network Bill of Materials" table: Role | Model | Qty | Justification
  row: DC Spine / DCI | 7800R3 | 4 | Jericho2 VOQ, broker bulk transfers
  row: Storage Leaf | 7280R3 | 8 | Deep buffer, absorb storage incast
  row: GPU/App Leaf | 7060X5 | 24 | Tomahawk4, low latency IPC
  row: Edge Router | 7280R3A | 4 | FlexRoute full BGP + CDN buffer
  row: OOB Mgmt | 720XP | 8 | Dedicated management plane
panel risks "Top 3 Architectural Risks"
  - "Storage Incast Drops: 1000s of GPUs writing video segments concurrently" @dc1.stg_l
  - "Elephant vs Mice: Bulk storage replication starving latency-sensitive APIs" @dc1.sp
  - "WAN Saturation: Losing a DC forces massive CDN-miss traffic across backbone" @dc1.sp
panel notes "Design & Operations Notes"
  - "CloudVision LANZ telemetry provides real-time microburst visibility."
  - "EVPN VRFs strictly isolate App-Meta (mice flows) from Storage-Origin (elephant flows)."
  - "Fault domains restricted by BGP local-as per PoP/DC; QoS priority queues implemented."
  - "Regional recovery relies on BGP Anycast shifting viewer traffic to the surviving Edge PoP."
