%% R1: AI cluster of 2,048 GPUs (256 nodes, 8x 400G per node).
%% R2: Dedicated non-blocking backend (scale-out) fabric with rail-optimized leaves.
%% R3: Separate frontend network for job scheduling and high-throughput storage network for parallel FS.
%% R4: Justify Arista SKUs (7800R4, 7060X6, 7060X5) based on buffer depth and radix needs.
%% R5: Detail RoCEv2 congestion control, DLB, failure domains, and CloudVision telemetry.
%% R6: Separate flow paths for GPU-to-GPU all-reduce and compute-to-storage checkpointing.
%% R7: Bill of Materials and Top 3 risks.
%% PLAN: Vertical stacked layout. The backend RoCEv2 fabric sits at the top (span 2), built on low-latency, shallow-buffer Tomahawk4/5 X-series for 1:1 rail mapping and hardware DLB.
%% PLAN: Compute tier in the middle, split into two pods to clearly visualize the GPU-to-GPU cross-pod collective flows.
%% PLAN: Shared Stateful Fabric at the bottom for frontend/storage. It uses Jericho3 R-series modular spines (7800R4) for deep VOQ buffers to absorb parallel FS checkpoint incast.
%% PLAN: Out-of-band management band at the very bottom for CVP LANZ telemetry, BMC, and switch management.

title "AI Training Cluster (2,048 GPUs)" sub="Lossless RoCEv2 AI backend (Tomahawk) & Deep-buffer storage fabric (Jericho)"
tiers bspine:"Backend Spine" bleaf:"Rail Leaf" node:"GPU Compute" fspine:"Storage Spine" fleaf:"Storage & FE Leaf" stor:"Storage & Svcs" svc:"Management"

site be "Backend AI Fabric (RoCEv2 Lossless)" at=0,0 span=2 kind=plane tone=purple
  bspine: dev bs "Backend spine" 7060X6 x16 badge=Tomahawk5,DLB
  bleaf:  dev rl1 "Rail leaves pod 1" 7060X5 x64 badge=Tomahawk4,RoCEv2 | dev rl2 "Rail leaves pod 2" 7060X5 x64 badge=Tomahawk4,RoCEv2
  mesh bspine -- bleaf "800G DLB"
end

site cmp "Compute Tier" at=0,1 span=2 tone=green
  node: svc p1 "GPU pod 1 (128 nodes)" gpu x128 badge=8x400G,1x100G | svc p2 "GPU pod 2 (128 nodes)" gpu x128 badge=8x400G,1x100G
end

site cst "Stateful Fabric (Frontend & Storage)" at=0,2 span=2 tone=blue
  fspine: pair ss "Storage/FE spine" 7800R4 badge=Jericho3,VOQ
  fleaf:  pair fl "Frontend leaf" 7050X4 x8 | pair sl "Storage leaf" 7280R3 x4 badge=Jericho2
  stor:   svc login "Slurm scheduling" server x6 | svc pfs "Parallel FS" storage x24 badge=NVMe-oF
  ss == fl "400G"
  ss == sl "400G"
  fl == login "25G"
  sl == pfs "100G"
end

site ops "Management & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "LANZ / Telemetry" database | dev oob "OOB mgmt" 720XP x16 | svc bmc "BMC IPMI" service
end

be.rl1 -- cmp.p1 "400G per rail"
be.rl2 -- cmp.p2 "400G per rail"
cmp.p1 -- cst.fl "Host 100G"
cmp.p2 -- cst.fl "Host 100G"
ops.cvp .. be "gNMI LANZ"
ops.cvp .. cst "gNMI"

flow ar "All-reduce (cross-pod collective)" tone=red: cmp.p1 > be.rl1 > be.bs > be.rl2 > cmp.p2
flow ckpt "Checkpoint write (host to FS)" tone=purple: cmp.p2 > cst.fl > cst.ss > cst.sl > cst.pfs

panel bom "Bill of Materials" table: Role | Model | Qty | Why
  row: Backend spine | 7060X6 | 16 | 64x800G, TH5, high radix for 1:1 scale
  row: Rail leaf | 7060X5 | 128 | 32x400G, TH4, ultra-low latency RoCEv2
  row: Storage spine | 7800R4 | 2 | Jericho3, VOQ, absorbs extreme incast
  row: Storage leaf | 7280R3 | 8 | Jericho2, deep buffers for NVMe-oF reads
  row: Frontend leaf | 7050X4 | 16 | Trident4, host OS/mgmt & Slurm IP fabric
  row: OOB mgmt | 720XP | 16 | 1G/10G PoE campus access for BMC/switches

panel risks "Top 3 Risks"
  - "Cascading PFC pause/deadlock halting the backend" @be.rl1
  - "Hash polarization assigning multiple elephant flows to one uplink" @be.bs
  - "Parallel FS checkpoint bursts overwhelming shallow buffers" @cst.ss

panel day2 "Design & Operations Notes"
  - "Congestion: ECN thresholds trigger DCQCN on NICs before PFC pause engages"
  - "Load Balancing: Hardware Dynamic Load Balancing (DLB) avoids ECMP hash polarization"
  - "Failure Domain: 1 backend spine loss = 1/16th rail bandwidth degradation, no node blackholes"
  - "Telemetry: CloudVision streams LANZ buffer metrics; BGP BFD isolates flapping optics in <50ms"
