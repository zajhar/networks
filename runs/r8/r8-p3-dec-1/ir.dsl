%% R1: AI Data Center with 2,048 GPUs (256x 8-GPU servers), 400G per GPU
%% R2: Dedicated non-blocking RoCEv2 backend fabric (rail-optimized)
%% R3: Separate frontend/storage network for job scheduling and parallel FS
%% R4: Justify hardware selection (7800R4 vs 7060X6 vs 7050X4) for buffer and radix profiles
%% R5: Show RoCEv2 congestion, DLB, telemetry, failure domains, BoM and risks
%% R6: Show GPU-to-GPU and Checkpoint-to-storage traffic flows
%% PLAN: 2-column layout to clearly separate the AI Backend (col 0) from the Storage/Frontend (col 1).
%% PLAN: Backend connects vertically to compute pods. Frontend/Storage Clos sits alongside.
%% PLAN: Compute nodes are split into two representative groups to cleanly demonstrate flow traversal.
%% PLAN: Hardware: R4 deep buffers (VOQ) handle RoCE and storage incast; X6 Tomahawk5 for ultra-low latency compute leaf.
title "2,048-GPU AI Training Cluster" sub="Non-blocking RoCEv2 Backend, Dedicated Frontend & Storage Fabrics"
tiers spine:"Spine" leaf:"Leaf" node:"Endpoints" svc:"Management"
site be "Backend Fabric (RoCEv2)" at=0,0 kind=plane tone=purple
  spine: dev bs "Backend spine" 7800R4 x8 badge=VOQ,RoCE-Incast
  leaf:  dev bl "Rail leaves (8 rails)" 7060X6 x16 badge=DLB,Tomahawk5
  mesh spine -- leaf "800G"
end
site st "Storage & Frontend Fabric" at=1,0 kind=plane tone=teal
  spine: dev ss "Storage spine" 7800R4 x2 badge=VOQ,Deep-Buffer
  leaf:  dev fl "Frontend leaf" 7050X4 x8 | dev sl "Storage leaf" 7280R3 x8 badge=NVMe-Incast,VOQ
  ss == fl "400G"
  ss == sl "400G"
end
site cmp "Compute Racks" at=0,1 tone=blue
  node: svc gpu1 "GPU nodes 1-128" gpu x128 | svc gpu2 "GPU nodes 129-256" gpu x128
end
site tgt "Storage & Services" at=1,1 tone=green
  node: svc slurm "Slurm / Login" server | svc pfs "Parallel FS" storage x24
end
site ops "Management & Telemetry" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision LANZ" controller | svc tel "gNMI Telemetry" database | dev oob "OOB mgmt" 720XP x8
end
be.bl -- cmp.gpu1 "8x400G per node"
be.bl -- cmp.gpu2 "8x400G per node"
cmp.gpu1 == st.fl "100G Frontend"
cmp.gpu2 == st.fl "100G Frontend"
st.fl == tgt.slurm "2x25G"
st.sl == tgt.pfs "400G NVMe-oF"
ops.cvp .. be "gNMI"
ops.cvp .. st "gNMI"
flow ar "GPU-to-GPU Collective" tone=red: cmp.gpu1 > be.bl > be.bs > be.bl > cmp.gpu2
flow ckpt "Checkpoint to Storage" tone=purple: cmp.gpu2 > st.fl > st.ss > st.sl > tgt.pfs
panel bom "Bill of materials" table: Role | Model | Qty | Justification
  row: Backend Spine | 7800R4 | 8 | Deep VOQ for RoCEv2 incast, massive 800G radix
  row: Rail Leaf | 7060X6 | 16 | Ultra-low latency Tomahawk5, 800G up / 400G down
  row: Storage Spine | 7800R4 | 2 | Deep VOQ buffer for multi-node storage bursts
  row: Storage Leaf | 7280R3 | 8 | Deep buffer absorbs parallel FS write bursts
  row: Frontend Leaf | 7050X4 | 8 | High radix IP fabric for CPU scheduling access
  row: OOB Mgmt | 720XP | 8 | Management network and BMC access
panel risks "Top 3 risks"
  - "PFC deadlocks causing fabric-wide congestion collapse" @be.bl
  - "Link flapping disrupts NCCL ring synchronization" @be.bs
  - "Hash polarization if DLB misconfigured on elephant flows" @be.bl
panel day2 "Day-2 operations"
  - "CloudVision LANZ tracks microbursts and PFC pauses"
  - "gNMI streaming telemetry isolates optic and link flapping"
  - "Dynamic Load Balancing (DLB) monitors link quality for flow distribution"
panel notes "Design notes"
  - "Backend: Non-blocking 2-tier Clos, 8 rails, 2 leaves per rail"
  - "RoCEv2 uses DSCP-based QoS, PFC for lossless classes, ECN/DCQCN"
  - "Storage network isolated to prevent AI traffic interfering with checkpoints"
