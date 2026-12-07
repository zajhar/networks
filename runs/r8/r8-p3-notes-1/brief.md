**Architecture & Tiers**
The design uses a single-site, multi-plane architecture. It separates the lossless AI backend from the stateful storage/frontend network to prevent elephant flows from impacting GPU synchronization.
*   **AI Backend (Rail-Optimized):** 2-tier Clos (Spine/Leaf) running eBGP. GPUs are aligned to 8 discrete rails.
*   **Frontend/Storage:** 2-tier Clos for CPU-based job scheduling and parallel filesystem access.
*   **Routing:** eBGP underlay with ECMP. No VXLAN overhead on the backend; pure IP routed fabric to maximize MTU and bandwidth. 

**Device Roles, SKUs, & Justification**
*   **Backend Spines (16x 7060X6):** 64x800G (used as 128x400G breakouts). *Justification:* Shallow buffer, ultra-low latency Tomahawk5. High radix allows connecting all 128 backend leaves in a single, non-blocking tier without requiring chassis.
*   **Backend Leaves (128x 7060X5):** 32x400G (16 down to GPUs, 16 up to Spines). *Justification:* Low-latency Tomahawk4 matches the 1:1 non-blocking rail design. Shallow buffers force fast end-to-end congestion control (DCQCN) rather than queuing.
*   **Storage & Frontend Spines (2x 7800R4):** Modular. *Justification:* Jericho3 with deep buffers and Virtual Output Queuing (VOQ). Essential for absorbing massive incast during parallel filesystem checkpointing without dropping packets.
*   **Storage Leaves (8x 7280R3):** Deep buffer (Jericho2) to handle heavy storage read/write bursts.
*   **Frontend Leaves (16x 7050X4):** 48x25G + 8x400G for host OS management, scheduling, and standard compute traffic.
*   **OOB Management (16x 720XP):** 1G/10G PoE campus access for BMC/IPMI and switch management.

**Traffic Flows & Resiliency**
*   **GPU-to-GPU Collective (All-Reduce):** GPU → 400G → Backend Leaf (7060X5) → 400G → Backend Spine (7060X6) → Backend Leaf → GPU. Traffic stays perfectly within its specific rail. Spine failure degrades rail bandwidth uniformly (1/16th loss per spine) rather than blackholing specific servers.
*   **Checkpoint-to-Storage (Scale-Up):** Host CPU → 100G NIC → Frontend Leaf (7050X4) → Storage Spine (7800R4) → Storage Leaf (7280R3) → Parallel FS node. Heavy incast is natively absorbed by the 7800R4's deep buffers and VOQ.

**RoCEv2, Load Balancing, & Telemetry**
*   **Lossless Ethernet:** PFC configured on backend/storage classes. ECN thresholds trigger DCQCN on the NICs to throttle flows before PFC pause frames lock the fabric.
*   **Load Balancing:** Dynamic Load Balancing (DLB) on the 7060X5/X6 backend monitors link utilization and dynamically shifts elephant flows to avoid ECMP hash polarization.
*   **CloudVision (CVP) / Telemetry:** Arista LANZ streams buffer utilization and microburst data via gRPC. CVP monitors PFC Tx/Rx rates to flag congested tiers. BGP BFD detects link flaps in <50ms; CloudVision alerts and isolates flapping links automatically to prevent fabric disruption.

**Top 3 Risks**
*   **PFC Deadlock:** Misconfigured RoCEv2 can cause cascading pause frames, halting the cluster. Mitigated by Arista PFC Watchdog.
*   **Optics Failures:** High-density 400G/800G optics are failure-prone. A single dirty fiber causes CRC errors, dropping GPU throughput. Mitigated by strict physical layer monitoring in CVP.
*   **Hash Polarization:** Standard ECMP can map multiple elephant flows to one uplink. Mitigated by hardware DLB on the Tomahawk switches.