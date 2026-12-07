%% R1: Design an AI training cluster network for 2,048 GPUs (256 servers x 8 GPUs).
%% R2: Dedicated non-blocking backend scale-out fabric with rail-optimized leaves.
%% R3: Separate frontend network for storage access and job scheduling.
%% R4: High-throughput storage network for parallel filesystem.
%% R5: Dedicated out-of-band (OOB) management network.
%% R6: Select and justify 7800R4 vs 7060X6 vs 7060X5 for each role based on buffers and radix.
%% R7: Cover RoCEv2 (PFC/ECN/DCQCN), DLB for elephant flows, and telemetry.
%% R8: Map GPU-to-GPU collective path and checkpoint-to-storage paths separately.
%% R9: Include a BoM and top three risks.
%% PLAN: Use a top-down layout: Backend RoCEv2 plane on top, AI compute in the middle, Frontend/Storage below, OOB band at the bottom.
%% PLAN: Backend relies on 7060X6 (Tomahawk 5) for ultra-low latency and massive 800G radix to minimize hops.
%% PLAN: Frontend/Storage uses deep-buffer R-series (7280R3A leaves, 7800R4 spines) to absorb TCP incast from 256 nodes simultaneously writing checkpoints.
%% PLAN: Compute is split into two logical pods to visually demonstrate the backend GPU collective flow vs the frontend storage flow.
title "2,048-GPU AI Cluster: Backend, Frontend & Storage fabrics" sub="8-Rail Non-Blocking RoCEv2, NVMe-oF Storage, Dedicated OOB"
tiers be_sp:"Backend Spine" be_lf:"Rail Leaf" node:"AI Compute" fe_lf:"Frontend Leaf" fe_sp:"Storage Spine" stor:"Storage Targets" svc:"Management"
site be "Backend AI Fabric (RoCEv2 scale-out)" at=0,0 kind=plane tone=purple
  be_sp: dev bs "Backend Spines" 7060X6 x16 badge=Tomahawk5,DLB
  be_lf: dev bl1 "Rail Leaves (Pod 1)" 7060X6 x16 badge=PFC,ECN | dev bl2 "Rail Leaves (Pod 2)" 7060X6 x16 badge=PFC,ECN
  mesh be_sp -- be_lf "800G"
end
site cmp "Compute Nodes (256 Servers)" at=0,1 tone=green
  node: svc gpu1 "AI Pod 1 (128 svrs)" server x128 badge=8x400G,1x100G | svc gpu2 "AI Pod 2 (128 svrs)" server x128 badge=8x400G,1x100G
end
site fe "Frontend & Storage Fabric" at=0,2 tone=blue
  fe_lf: dev fl "Frontend Leaves" 7280R3A x12 badge=Deep-Buffer
  fe_sp: pair fs "Storage Core" 7800R4 badge=Jericho3,VOQ
  stor: svc pfs "Parallel FS" storage x24 badge=NVMe-oF
  fl == fs "400G IP"
  fs == pfs "400G NVMe"
end
site ops "Out-of-Band & Telemetry" at=0,3 kind=band tone=amber
  svc: svc cvp "CloudVision" controller badge=LANZ,Telemetry | dev oob "OOB Mgmt" 720XP x10 | svc bmc "IPMI & BMC" service
end
be.bl1 -- cmp.gpu1 "8x400G RoCEv2"
be.bl2 -- cmp.gpu2 "8x400G RoCEv2"
cmp.gpu1 -- fe.fl "100G Frontend"
cmp.gpu2 -- fe.fl "100G Frontend"
ops.cvp .. be "gNMI"
ops.cvp .. fe "gNMI"
ops.oob .. cmp "1G IPMI"
flow ar "GPU All-Reduce Collective" tone=red: cmp.gpu1 > be.bl1 > be.bs > be.bl2 > cmp.gpu2
flow ckpt "Checkpoint Write" tone=teal: cmp.gpu2 > fe.fl > fe.fs > fe.pfs
panel bom "Bill of Materials & SKU Justification" table: Role | Model | Qty | Justification
  row: Backend Spine | 7060X6 | 16 | 64x800G radix, shallow buffer, ultra-low latency (Tomahawk 5)
  row: Backend Leaf | 7060X6 | 32 | Rail-optimized for RoCEv2, high radix eliminates extra tiers
  row: Frontend Leaf | 7280R3A | 12 | Jericho2C+ deep buffers absorb TCP incast from compute nodes
  row: Storage Spine | 7800R4 | 2 | Modular Jericho3 VOQ, natively prevents Head-of-Line blocking
  row: OOB Mgmt | 720XP | 10 | 48x1G + 25G uplinks for scalable BMC/IPMI access
panel risks "Top 3 Risks"
  - "PFC Deadlocks: Misconfigured QoS trust boundaries can cause cascading pause frames" @be.bl1
  - "Checkpoint Incast: 256 nodes writing to storage simultaneously risks saturating buffers" @fe.fl
  - "Hash Polarization: Identical entropy in un-optimized jobs limits throughput" @be.bs
panel day2 "Day-2 Operations & Congestion Control"
  - "Tomahawk 5 Dynamic Load Balancing (DLB) dynamically re-routes GPU elephant flows across equal-cost paths."
  - "DCQCN on NICs preemptively throttles injection rates based on ECN marks to avoid triggering PFC."
  - "CloudVision LANZ and streaming telemetry track per-queue microbursts and PFC Tx/Rx frame counters."
  - "Optical telemetry ensures strict thermal validation to prevent 800G transceiver failures."
