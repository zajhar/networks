%% R1: Two regional data centres (primary + secondary) separated into App, GPU, and Storage pods.
%% R2: Two representative Edge PoPs handling CDN delivery and upload routing.
%% R3: Segregated services for Ingress, Message Queues, GPU Transcoding, Metadata DB, and S3 Object Storage.
%% R4: Explicit R-Series (Deep Buffer) vs X-Series (Low Latency) mapping based on media workloads.
%% R5: Upload-to-publish flow tracing content from creator to storage via GPU transcode workers.
%% R6: Viewer playback flow showing CDN edge cache miss backhauling to Origin server.
%% R7: Network BoM, Management automation band, and top three architectural risks.
%% PLAN: Top row holds Global Users (span=2); row 1 holds mirrored Edge PoPs (Americas/EMEA) for local caching.
%% PLAN: Row 2 holds mirrored regional DCs in columns 0 and 1, creating direct vertical paths for backhaul.
%% PLAN: R-Series 7280R3 utilized at Edge, PoP, and Storage for deep buffer/incast absorption during massive media transfers.
%% PLAN: X-Series 7060X5/7050X4 utilized in Spine, App, and GPU tiers for low-latency compute and high-radix transcode jobs.
%% PLAN: Bottom row holds the global operations band spanning both columns for telemetry and CloudVision.

title "Global Video Platform" sub="10M uploads/day, 5M CCU; Arista EVPN-VXLAN, R/X-Series Role Mapping"
tiers ext:"Internet" pop:"Edge CDN" edge:"DC Border" spine:"DC Spine" leaf:"DC Leaf" svc:"Services"

site net "Global Users" at=0,0 span=2 kind=zone tone=slate
  ext: svc up_usr "Content Creators" user | svc dl_usr "Video Viewers" user
end

site pop1 "Edge PoP 1 (Americas)" at=0,1 tone=teal
  pop: pair pr "Peering/CDN Router" 7280R3 badge=Peering,VOQ
  svc: svc cdn "CDN Cache Edge" cdn x40
  pr == cdn "2x100G"
end

site pop2 "Edge PoP 2 (EMEA/APAC)" at=1,1 like=pop1

site dc1 "Region 1 (Primary DC)" at=0,2 tone=blue
  edge:  pair be "Border Leaf" 7280R3 badge=MACsec,DCI
  spine: pair sp "Spine" 7060X5
  leaf:  pair al "App/Meta Leaf" 7050X4 | pair tl "GPU/Media Leaf" 7060X5 | pair sl "Storage/Origin Leaf" 7280R3 badge=DeepBuffer
  svc:   [app "App & Metadata" tone=purple: svc ing "Ingress/API" service, svc q "Processing Queue" queue, svc db "Metadata DB" database] | [gpu "Transcoding" tone=amber: svc wrk "GPU Farm" gpu x100] | [obj "Content Store" tone=green: svc s3 "Object Storage" storage badge=Exabyte, svc org "Origin Server" server]
  be == sp "2x400G"
  mesh spine -- leaf "eBGP 4x100G"
  al == ing "25G"
  al == q "25G"
  al == db "25G"
  tl == wrk "2x100G"
  sl == s3 "2x100G"
  sl == org "2x100G"
end

site dc2 "Region 2 (Secondary DC)" at=1,2 like=dc1

site ops "Global Management & OOB" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD Automation" service | svc tel "Telemetry/DANz" database | dev oob "OOB Mgmt" 720XP x10
end

net.up_usr -p- pop1.pr "Upload API"
net.up_usr -p- pop2.pr "Upload API"
net.dl_usr -p- pop1.pr "Video Stream"
net.dl_usr -p- pop2.pr "Video Stream"

pop1.pr -w- dc1.be "Backhaul EVPN"
pop2.pr -w- dc2.be "Backhaul EVPN"
dc1.be -w- dc2.be "DCI 4x800G"

dc1.s3 >> dc2.s3 "Async Rep"

ops.cvp .. dc1 "gNMI/Streaming"
ops.cvp .. dc2 "gNMI/Streaming"
ops.cvp .. pop1 "gNMI"
ops.cvp .. pop2 "gNMI"

flow upload "Upload & Process" tone=purple: net.up_usr > pop1.pr > dc1.be > dc1.sp > dc1.al > dc1.ing > dc1.al > dc1.sp > dc1.tl > dc1.wrk > dc1.tl > dc1.sp > dc1.sl > dc1.s3
flow playback "Viewer Play (Cache Miss)" tone=blue: net.dl_usr > pop1.pr > dc1.be > dc1.sp > dc1.sl > dc1.org

panel bom "Network Hardware BoM" table: Role | Model | Qty | Rationale
  row: Peering & Edge | 7280R3 | 8 | Deep buffer, large full Internet tables, CDN egress
  row: DC Spine | 7060X5 | 4 | High radix 400G, X-Series low latency core
  row: GPU/Transcode Leaf | 7060X5 | 4 | X-Series 400G bandwidth for media compute clusters
  row: App/Metadata Leaf | 7050X4 | 4 | Cost-effective EVPN feature-rich compute leaf
  row: Storage/Origin Leaf | 7280R3 | 4 | R-Series deep buffer for S3 incast absorption
  row: OOB Management | 720XP | 10 | Standard out-of-band management access

panel risks "Top 3 Architectural Risks"
  - "Massive S3 async replication storms saturating DCI links (Mitigate: VOQ + Strict QoS)" @dc1.be
  - "CDN cache miss thundering herd overloading Origin capacity" @pop1.pr
  - "Incast packet drops during bulk GPU transcode output to object store" @dc1.sl

panel notes "Automation & Telemetry"
  - "CloudVision (CVP) orchestrates zero-touch provisioning and hitless upgrades globally"
  - "Arista Validated Designs (AVD) + GitOps CI/CD pipelines render all EVPN-VXLAN configs"
  - "DANz streaming telemetry tracks precise queue depth for transcode incast visibility"
