%% R1: AI training cluster of 2,048 GPUs (256 servers x 8 GPUs)
%% R2: Dedicated non-blocking backend RoCEv2 fabric using 7060X6 (Tomahawk5)
%% R3: Separate frontend network for IP scheduling using 7050X4
%% R4: High-throughput storage network with 7800R4 (Jericho3) to absorb PFS incasts
%% R5: Out-of-band management network with 720XP for BMC and telemetry
%% R6: Detail congestion control (PFC/ECN/DCQCN), DLB, and failure domains
%% R7: Show GPU collective all-reduce flow and checkpoint-to-storage flow
%% R8: Include BoM table and top 3 risks panel mapped to devices
%% PLAN: 2-column grid. Row 0: Backend (RoCEv2) on left, Frontend (IP) on right.
%% PLAN: Row 1: Compute pod (GPU servers) spanning both columns so fabrics feed it from above.
%% PLAN: Row 2: Storage Core and PFS nodes spanning both columns, fed from compute above.
%% PLAN: Row 3: Management band at the bottom.
%% PLAN: Flows explicitly highlight the GPU-to-GPU backend path and GPU-to-Storage IP path.
title "2,048-GPU AI Cluster" sub="Dedicated RoCEv2 backend, separate IP frontend, and Jericho3 NVMe storage core"
tiers spine:"Fabric Spine" leaf:"Fabric Leaf" node:"Compute Nodes" score:"Storage Core" stor:"Storage Targets" svc:"Management"
site be "Backend Fabric (RoCEv2)" at=0,0 kind=plane tone=purple
  spine: dev bs "Backend spine" 7060X6 x16
  leaf:  dev rl1 "Rail leaves Pod A" 7060X6 x16 badge=PFC,DLB | dev rl2 "Rail leaves Pod B" 7060X6 x16 badge=PFC,DLB
  mesh spine -- leaf "800G"
end
site fe "Frontend Fabric" at=1,0 tone=blue
  leaf: dev fl "Frontend leaves" 7050X4 x8
  svc:  svc login "Login / Slurm" server x4
  fl -- login "25G"
end
site cmp "AI Compute (2,048 GPUs)" at=0,1 span=2 tone=green
  node: svc gpu1 "Source GPU servers" gpu x128 badge=DCQCN | svc gpu2 "Target GPU servers" gpu x128 badge=DCQCN
end
site st "Storage Fabric" at=0,2 span=2 tone=teal
  score: pair sc "Storage Core" 7800R4 badge=VOQ,deep-buffer
  stor:  svc pfs "Parallel FS Nodes" storage x40 badge=NVMe-oF
  sc == pfs "400G"
end
site ops "Out-of-Band & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "LANZ Collector" database | dev oob "OOB Mgmt" 720XP x8
end
be.rl1 -- cmp.gpu1 "8x400G RoCEv2"
be.rl2 -- cmp.gpu2 "8x400G RoCEv2"
fe.fl -- cmp.gpu1 "100G IP"
fe.fl -- cmp.gpu2 "100G IP"
cmp.gpu1 == st.sc "400G Storage"
cmp.gpu2 == st.sc "400G Storage"
ops.cvp .. be "gNMI"
ops.cvp .. st "gNMI"
flow coll "GPU Collective (All-Reduce)" tone=red: cmp.gpu1 > be.rl1 > be.bs > be.rl2 > cmp.gpu2
flow ckpt "Checkpoint to Storage" tone=purple: cmp.gpu2 > st.sc > st.pfs
panel bom "Bill of Materials" table: Role | Model | Qty | Justification
  row: Backend Spine | 7060X6 | 16 | 800G, scale-out non-blocking
  row: Backend Leaf | 7060X6 | 32 | RoCEv2, low latency Tomahawk5
  row: Storage Core | 7800R4 | 2 | Jericho3 deep buffer for incast
  row: Frontend Leaf | 7050X4 | 8 | General IP routing, job mgmt
  row: OOB Mgmt | 720XP | 8 | BMC and telemetry ports
panel risks "Top 3 Risks"
  - "PFC deadlocks causing cascading fabric pauses" @be.rl1
  - "High 400G/800G transceiver failure rates disrupting collectives" @be.bs
  - "Misconfigured DCQCN parameters causing severe throughput degradation" @cmp.gpu1
panel notes "Design & RoCEv2 Notes"
  - "RoCEv2 control: PFC lossless classes, ECN marking, DCQCN host throttling"
  - "Dynamic Load Balancing (DLB) prevents elephant flow hash collisions"
  - "Rail isolation ensures failure drops only 1 GPU per node (7 rails continue)"
panel day2 "Day-2 Operations"
  - "CloudVision LANZ streams microburst data in real-time"
  - "State-streaming detects link flaps and grey failures for proactive draining"
