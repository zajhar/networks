%% R1: 2,048 GPUs AI cluster (256 servers x 8 GPUs) with 400G per GPU backend network.
%% R2: Dedicated non-blocking backend RoCEv2 fabric with rail-optimized leaves.
%% R3: Separate frontend network for scheduling and separate high-throughput storage network.
%% R4: Justify hardware choices (7800R4 vs 7060X6 vs 7060X5) for buffer and radix in BoM.
%% R5: Address RoCEv2 congestion, load balancing, failure domains, and telemetry in notes.
%% R6: Separate visual flows for the GPU collective path and checkpointing path.
%% PLAN: Top plane is the dedicated RoCEv2 backend (7800R4 deep buffer spines to handle incast, 7060X6 rail leaves for low latency).
%% PLAN: Compute tier in the middle bridges the backend and frontend/storage networks (natural vertical traffic flow).
%% PLAN: Frontend (job scheduling) uses 7060X5 (high radix IP fabric); Storage uses 7280R3 for necessary VOQ checkpoint absorption.
%% PLAN: Operations band at the bottom provides CloudVision monitoring, gNMI telemetry, and OOB access to all planes.
title "2,048-GPU AI Training Cluster" sub="8-rail RoCEv2 backend, NVMe-oF storage, separate frontend & OOB mgmt"
tiers spine:"AI Spine" leaf:"Rail Leaf" node:"GPU Compute" fspine:"FE Spine" fleaf:"FE/Storage Leaf" stor:"Endpoints" ops:"Operations"
site be "Backend AI Fabric (RoCEv2 scale-out)" at=0,0 span=2 kind=plane tone=purple
  spine: dev bs "AI Spine" 7800R4 x8 badge=Jericho3,VOQ
  leaf: dev rl1 "Rails 1-4 Leaves" 7060X6 x16 badge=PFC,ECN | dev rl2 "Rails 5-8 Leaves" 7060X6 x16 badge=PFC,ECN
  mesh spine -- leaf "800G"
end
site cmp "AI Compute Nodes (256 Servers)" at=0,1 span=2 tone=green
  node: svc gpu1 "GPU Pod 1 (128 servers)" gpu x128 | svc gpu2 "GPU Pod 2 (128 servers)" gpu x128
end
site fe "Frontend Fabric" at=0,2 tone=blue
  fspine: pair fs "Frontend Spine" 7060X5
  fleaf: pair fl "Frontend Leaf" 7050X4 x4
  stor: svc slurm "Slurm / Login" server x6
  fs == fl "2x400G"
  fl == slurm "25G"
end
site st "Storage Fabric" at=1,2 tone=teal
  fleaf: pair sl "Storage Leaf" 7280R3 x8 badge=VOQ,buffer
  stor: svc pfs "Parallel FS (NVMe)" storage x32 badge=20PB
  sl == pfs "2x400G"
end
site ops "Management & Telemetry" at=0,3 span=2 kind=band tone=amber
  ops: svc cvp "CloudVision" controller | svc tel "Telemetry / LANZ" database | dev oob "OOB mgmt" 720XP x24 | svc bmc "BMC / IPMI" service
end
be.rl1 -- cmp.gpu1 "400G per rail"
be.rl1 -- cmp.gpu2 "400G per rail"
be.rl2 -- cmp.gpu1 "400G per rail"
be.rl2 -- cmp.gpu2 "400G per rail"
cmp.gpu1 == fe.fl "2x100G IP"
cmp.gpu2 == fe.fl "2x100G IP"
cmp.gpu1 == st.sl "2x200G NVMe"
cmp.gpu2 == st.sl "2x200G NVMe"
ops.cvp .. be "gNMI"
ops.cvp .. st "gNMI"
ops.cvp .. fe "gNMI"
flow coll "All-Reduce Collective" tone=red: cmp.gpu1 > be.rl1 > be.bs > be.rl2 > cmp.gpu2
flow ckpt "Checkpoint to NVMe" tone=purple: cmp.gpu2 > st.sl > st.pfs
panel bom "Hardware Justification (BoM)" table: Role | Model | Qty | Justification (Buffer & Radix)
  row: Backend Spine | 7800R4 | 8 | Deep buffer Jericho3 easily handles massive many-to-one all-reduce incasts
  row: Rail Leaf | 7060X6 | 32 | Shallow buffer Tomahawk5 chosen for ultra-low latency and 800G high radix
  row: Frontend Fabric | 7060X5 | 2 | Tomahawk4 provides high radix general IP forwarding where VOQ is unneeded
  row: Storage Leaf | 7280R3 | 16 | R-Series deep buffer required over X-Series to absorb synchronous checkpoint bursts
  row: OOB Mgmt | 720XP | 24 | Standard 1G/10G for BMC and IPMI
panel risks "Failure Domains & Top 3 Risks"
  - "Backend leaf failure degrades an entire rail (mitigated by NCCL multi-rail software fallback)" @be.rl1
  - "PFC storms and head-of-line blocking if lossless Ethernet ECN thresholds are misconfigured" @be.bs
  - "Simultaneous cluster-wide checkpointing saturating storage leaf uplinks" @st.sl
panel day2 "RoCEv2, Load Balancing & Day-2"
  - "Congestion: DCQCN deployed; switches mark ECN, end-hosts slow down before PFC pause frames trigger"
  - "Load Balancing: Dynamic Load Balancing (DLB) sprays elephant flows across non-blocking spines"
  - "Telemetry: CloudVision streams hardware queue depths and microburst LANZ data via gNMI"
  - "Link Monitoring: Automation detects optical flapping and isolates congested links before job scheduling"
