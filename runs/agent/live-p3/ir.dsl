%% R1: AI cluster with 2,048 GPUs (256 servers x 8 GPUs), 400G per GPU.
%% R2: Dedicated non-blocking backend RoCEv2 fabric with rail-optimized leaves.
%% R3: Separate frontend network for job scheduling and storage network for parallel FS.
%% R4: Model choice (7800R4, 7060X6, 7060X5) justified by buffer and radix needs.
%% R5: Cover RoCEv2 CC, load balancing, failure domains, and CVP telemetry.
%% R6: Flows for GPU-to-GPU collective and checkpoint-to-storage; BoM and Risks panels.
%% PLAN: Backend (col 0) is a rail-optimized plane using 7800R4 spines (deep buffer/VOQ for incast) and 7060X6 leaves (TH5 ultra-low latency).
%% PLAN: Frontend (col 1) uses 7060X5 for standard IP routing, sitting beside the backend.
%% PLAN: Compute tier spans both columns, allowing vertical alignment of 8x400G rail uplinks and frontend uplinks.
%% PLAN: Dedicated storage fabric uses R-series (7280R3) to absorb massive checkpoint incast. OOB management band spans the bottom.
title "2,048-GPU AI Training Cluster" sub="8-rail non-blocking RoCEv2 backend, dedicated frontend & parallel storage fabrics"
tiers spine:"Spine" leaf:"Leaf" node:"Compute" sleaf:"Storage leaf" stor:"Storage" svc:"Operations"
site be "Backend RoCEv2 Fabric" at=0,0 kind=plane tone=purple
  spine: dev bs "Backend Spine" 7800R4 x8 badge=VOQ,800G
  leaf: dev rl "Rail Leaves (8 rails)" 7060X6 x32 badge=PFC,ECN
  mesh spine -- leaf "800G DLB"
end
site fe "Frontend Fabric" at=1,0 tone=blue
  spine: pair fs "Frontend Spine" 7060X5
  leaf: pair fl "Frontend Leaf" 7060X5 x4
  fs == fl "400G IP"
end
site cmp "AI Compute Nodes (256 servers, 8 GPUs/node)" at=0,1 span=2 tone=green
  node: svc pod1 "GPU Pod 1 (128 nodes)" gpu x128 | svc pod2 "GPU Pod 2 (128 nodes)" gpu x128
end
site st "Parallel Storage Fabric" at=0,2 span=2 tone=teal
  sleaf: pair sl "Storage Leaf" 7280R3 x4 badge=VOQ,deep-buffer
  stor: svc pfs "Parallel FS Targets" storage x32 badge=NVMe-oF
  sl == pfs "400G"
end
site ops "Out-of-Band Management & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "Telemetry Collector" database | dev oob "OOB Switch" 720XP x10
end
be.rl -- cmp.pod1 "8x400G Rails"
be.rl -- cmp.pod2 "8x400G Rails"
fe.fl -- cmp.pod1 "2x200G IP"
fe.fl -- cmp.pod2 "2x200G IP"
cmp.pod1 == st.sl "2x400G NVMe"
cmp.pod2 == st.sl "2x400G NVMe"
ops.cvp .. be "gNMI / Flow"
ops.cvp .. fe "gNMI"
ops.cvp .. st "gNMI"
flow ar "GPU Collective (All-Reduce)" tone=red: cmp.pod1 > be.rl > be.bs > be.rl > cmp.pod2
flow ckpt "Checkpoint to Storage" tone=purple: cmp.pod2 > st.sl > st.pfs
panel bom "Bill of Materials & Model Justification" table: Role | Model | Qty | Justification
  row: Backend Spine | 7800R4 | 8 | Modular, deep buffer VOQ to absorb incast, massive 800G radix
  row: Backend Leaf | 7060X6 | 32 | TH5, ultra-low latency, shallow buffer, 800G downlinks
  row: Frontend | 7060X5 | 10 | TH4, high radix for IP routing and job scheduling
  row: Storage Leaf | 7280R3 | 8 | Deep buffer VOQ to absorb massive checkpoint bursts
  row: OOB Mgmt | 720XP | 10 | 1G/10G for BMC, IPMI and management interfaces
panel notes "Design Notes (CC, LB & Telemetry)"
  - "RoCEv2 Congestion: DCQCN with per-queue PFC and ECN enabled on all backend interfaces."
  - "Load Balancing: Packet spraying or dynamic load balancing (DLB) avoids hash collisions for elephant flows."
  - "Failure Domains: Rail-optimized design strictly isolates failure domains per GPU index."
  - "Telemetry: CloudVision streams real-time queue depths to instantly detect flapping or congested links."
panel risks "Top 3 Risks"
  - "Head-of-line blocking if PFC storms cascade across the backend." @be.rl
  - "Optics failure rates at 800G scale can degrade rail non-blocking guarantees." @be.bs
  - "Simultaneous checkpoints from 256 nodes overwhelming storage leaf buffers." @st.sl
