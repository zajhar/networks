%% R1: Global YouTube-style video platform: 2 regional DCs, 2 edge PoPs.
%% R2: Separate upload, queues, GPU transcode, metadata, object storage, origin, CDN edge.
%% R3: Hardware choice: R-Series for buffering/WAN, X-Series for latency/radix.
%% R4: End-to-end flows for Upload-to-publish and Viewer-to-edge playback.
%% R5: Traffic types: latency-sensitive app, bulk video, storage repl, streaming.
%% R6: Features: segmentation, congestion visibility, automated mgmt (CloudVision).
%% R7: Network BoM, Top 3 Risks, and Day-2 operations panels.
%% PLAN: 2x4 macro grid. Row 0: Global Internet (span 2). Row 1: Edge PoP 1 & 2 side-by-side.
%% PLAN: Row 2: Regional DC 1 & 2 side-by-side. Row 3: Management band (span 2).
%% PLAN: R-Series used for CDN Edge, DC Border, and Storage Leaf (deep buffer for heavy egress/incast).
%% PLAN: X-Series used for DC Spine, App Leaf, and GPU Leaf (low latency, high radix).
title "Global Video Platform Network Architecture" sub="10M daily uploads, 5M concurrent viewers. EVPN-VXLAN, eBGP underlay, MACsec DCI."
tiers ext:"Global Internet" pop:"CDN Edge PoP" edge:"DC Border / DCI" spine:"DC Spine" leaf:"DC Leaf" svc:"Compute & Storage"
site net "Internet & Global Users" at=0,0 span=2 kind=zone tone=slate
  ext: svc view "5M Viewers" user | svc upl "10M Uploaders" user | svc isp "Global Transit / ISPs" internet x4
  view -- isp "HTTPS Streaming"
  upl -- isp "HTTPS Upload"
end
site pop1 "Edge PoP 1 (Americas)" at=0,1 tone=teal
  pop: pair pe "CDN Edge Router" 7280R3 badge=Peering,VOQ
  svc: svc cdn "CDN Caches" cdn x50
  pe == cdn "100G Streaming"
end
site pop2 "Edge PoP 2 (EMEA)" at=1,1 like=pop1
site dc1 "Regional DC 1 (US-East)" at=0,2 tone=blue
  edge:  pair be "DC Border" 7280R3 badge=MACsec,DCI
  spine: pair sp "DC Spine" 7060X5 badge=400G
  leaf:  pair al "App Leaf" 7050X4 | pair gl "GPU Leaf" 7060X5 | pair sl "Storage Leaf" 7280R3 badge=Deep,Buffer
  svc:   [app "App & Metadata": svc api "Upload API" service x20, svc meta "Metadata DB" database, svc q "Kafka Queues" queue] | [gpu "Processing": svc wrk "GPU Workers" gpu x100] | [store "Storage": svc obj "Object Store" storage badge=Exabyte, svc orig "Origin Servers" server x40]
  be == sp "400G EVPN"
  mesh spine -- leaf "2x100G eBGP"
  al == api "25G"
  al == meta "25G"
  al == q "25G"
  gl == wrk "100G RoCE"
  sl == obj "100G"
  sl == orig "100G"
end
site dc2 "Regional DC 2 (EU-West)" at=1,2 like=dc1
site ops "Platform Management" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "Telemetry / LANZ" database | dev oob "OOB Switch" 720XP x4
end
net.isp -p- pop1.pe "Transit/IX"
net.isp -p- pop2.pe "Transit/IX"
net.isp -p- dc1.be "Bulk Ingress"
net.isp -p- dc2.be "Bulk Ingress"
pop1.pe -w- dc1.be "Backbone"
pop2.pe -w- dc2.be "Backbone"
dc1.be -w- dc2.be "MACsec 400G"
dc1.obj >> dc2.obj "Cross-region Sync"
ops.cvp .. dc1 "gNMI / ZTP"
ops.cvp .. pop1 "gNMI / ZTP"
flow upload "Upload Flow (App Traffic)" tone=purple: net.upl > net.isp > dc1.be > dc1.sp > dc1.al > dc1.api
flow play "Playback Flow (Streaming)" tone=green: net.view > net.isp > pop2.pe > pop2.cdn
panel bom "Platform Network BoM" table: Role | Model | Qty | Justification
  row: CDN Edge PoP | 7280R3 | 4 | R-Series: Full tables, VOQ for streaming egress
  row: DC Border | 7280R3 | 4 | R-Series: Deep buffer for WAN/ISP, MACsec DCI
  row: DC Spine | 7060X5 | 4 | X-Series: Tomahawk4, high radix 400G backbone
  row: Storage Leaf | 7280R3 | 4 | R-Series: Incast absorption for bulk object writes
  row: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues
  row: OOB Mgmt | 720XP | 4 | 1G/10G campus access for hardware mgmt
panel risks "Top 3 Design Risks"
  - "Storage replication lag over trans-Atlantic DCI" @dc1.obj
  - "GPU transcoding saturation during viral upload spikes" @dc1.wrk
  - "Global ISP routing asymmetry degrading CDN cache hit ratios" @net.isp
panel day2 "Day-2 Operations & Features"
  - "Congestion Visibility: Arista DANZ/LANZ enabled on Storage and CDN Edge leaves."
  - "Failure Containment: Strict EVPN-VXLAN VRF segmentation (APP, GPU, STORE)."
  - "Automation: CloudVision AVD configures eBGP underlay and hitless leaf upgrades."
  - "Regional Recovery: Anycast CDN routing fails over to origin delivery if PoP is lost."
