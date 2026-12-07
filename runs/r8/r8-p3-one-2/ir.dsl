%% R1: AI training cluster of 2,048 GPUs (256 nodes x 8 GPUs, 400G per GPU).
%% R2: Dedicated non-blocking RoCEv2 backend fabric with rail-optimized leaves.
%% R3: Separate frontend network for job scheduling and storage access.
%% R4: Dedicated high-throughput storage network for parallel filesystem.
%% R5: Justify hardware choices (7800R4 vs 7060X6 vs 7060X5) based on buffer and radix.
%% R6: Address congestion (PFC/ECN/DCQCN), DLB for elephant flows, and failure domains.
%% R7: Explain CloudVision and telemetry for link health and congestion.
%% R8: Show specific flows for GPU-to-GPU (collective) and checkpoint-to-storage.
%% R9: Include BoM and top 3 risks panels with representative visual counts.
%% PLAN: Data centre is modelled in 4 macro rows: Backend/Frontend fabrics on top, Compute nodes below them, Storage below compute, and OOB/Mgmt at the bottom.
%% PLAN: Backend uses 7060X6 (Tomahawk5, high radix/low latency) for rail leaves, and 7800R4 (Jericho3, VOQ deep buffer) for spines to absorb all-to-all incast.
%% PLAN: Compute is split into two blocks to cleanly illustrate the cross-pod All-Reduce flow through the spine.
%% PLAN: Storage uses 7280R3 leaves for deep-buffer NVMe checkpoint absorption. Frontend uses 7060X5 for general IP forwarding.
title "2,048-GPU AI Training Cluster" sub="Dedicated RoCEv2 backend, parallel storage fabric, and Slurm frontend"
tiers spine:"Spine" leaf:"Leaf" node:"Compute" sleaf:"Storage leaf" stor:"Storage tier" svc:"Management"
site be "Backend fabric (RoCEv2)" at=0,0 kind=plane tone=purple
  spine: dev bs "AI Spine" 7800R4 x8 badge=VOQ,Jericho3
  leaf:  dev rl1 "Rail leaves 1-4" 7060X6 x16 badge=PFC,ECN | dev rl2 "Rail leaves 5-8" 7060X6 x16 badge=PFC,ECN
  mesh spine -- leaf "800G DLB"
end
site fe "Frontend fabric" at=1,0 tone=blue
  spine: pair fs "Frontend spine" 7060X5
  leaf:  pair fl "Frontend leaf" 7060X5 x4 | svc login "Job Scheduler" server x4
  fs == fl "4x400G"
  fl == login "100G IP"
end
site cmp "Compute tier (256 Nodes)" at=0,1 span=2 tone=green
  node: svc p1 "Nodes 1-128" gpu x128 badge=1024-GPUs | svc p2 "Nodes 129-256" gpu x128 badge=1024-GPUs
end
site st "Storage fabric" at=0,2 span=2 tone=teal
  sleaf: pair sl "Storage leaf" 7280R3 x8 badge=VOQ,deep-buffer
  stor:  svc pfs "Parallel FS" storage x32 badge=NVMe-oF
  sl == pfs "4x200G"
end
site ops "OOB & Telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc tel "LANZ Collector" database | dev oob "OOB Mgmt" 720XP x32
end
be.rl1 -- cmp.p1 "8x400G per node"
be.rl2 -- cmp.p2 "8x400G per node"
fe.fl -- cmp.p1 "2x100G frontend"
fe.fl -- cmp.p2 "2x100G frontend"
cmp.p1 == st.sl "2x200G storage"
cmp.p2 == st.sl "2x200G storage"
ops.cvp .. be "gNMI / LANZ"
ops.cvp .. fe "gNMI"
ops.cvp .. st "gNMI"
flow ar "GPU All-Reduce" tone=red: cmp.p1 > be.rl1 > be.bs > be.rl2 > cmp.p2
flow ckpt "Model Checkpoint" tone=purple: cmp.p2 > st.sl > st.pfs
panel bom "Hardware Selection & Justification" table: Role | Model | Qty | Justification
  row: AI Spine | 7800R4 | 8 | Jericho3 VOQ & deep buffer absorbs all-to-all elephant incast
  row: Rail Leaf | 7060X6 | 32 | Tomahawk5 high 800G radix, ultra-low latency for rail switching
  row: Frontend | 7060X5 | 10 | Tomahawk4 shallow buffer, sufficient for IP/scheduling traffic
  row: Storage Leaf | 7280R3 | 16 | J2C+ deep buffers prevent drops during massive NVMe read/writes
  row: OOB Switch | 720XP | 32 | Campus SKU for BMC, IPMI, and management network access
panel risks "Top 3 risks"
  - "Hash polarization on elephant flows without Dynamic Load Balancing (DLB)" @be.bs
  - "Head-of-line blocking or PFC deadlocks if DCQCN is misconfigured" @be.rl1
  - "Correlated 800G optics failures degrading a single rail failure domain" @be.rl2
panel day2 "Day-2 Operations & Telemetry"
  - "CloudVision streams LANZ microburst data to detect congested or flapping optic links."
  - "Per-queue PFC/ECN counters monitored in real-time to adjust DCQCN endpoint thresholds."
  - "Job schedulers query topology state to assign nodes within healthy rail failure domains."
panel notes "Architecture Notes"
  - "Backend is strictly non-blocking (1:1), 8-rail optimized layout to minimize spine hops."
  - "Frontend handles Slurm scheduling and container pulls; completely isolated from RoCE."
  - "Storage fabric handles rapid model checkpointing without impacting GPU collectives."
