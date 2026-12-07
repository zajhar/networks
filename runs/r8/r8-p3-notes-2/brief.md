**Site & Architecture Overview**
Single-site, purpose-built AI data center featuring a strictly non-blocking, two-tier Clos backend (compute) and a separate two-tier deep-buffer frontend/storage fabric.

*   **Backend AI Fabric (Scale-Out):** 8 independent rail planes. Pure eBGP IPv4 routing to maximize hashing and minimize overhead. 
*   **Frontend/Storage Fabric:** Separated to prevent job-scheduling/checkpointing traffic from inducing jitter on GPU collectives. eBGP IP routing.
*   **OOB Management:** Dedicated physical network for IPMI/BMC and switch management.

**Device Roles, SKUs, and Justification**
*   **Backend Leaf (32x 7060X6):** 4 leaves per rail plane. Radix split: 32x 800G to 64x 400G downlinks (connecting 64 GPUs), and 32x 800G uplinks. Chosen over 7060X5 for Tomahawk 5’s 64x800G radix, enabling a 2-tier design for 2,048 GPUs while retaining ultra-low latency.
*   **Backend Spine (16x 7060X6):** 2 spines per rail plane. Each connects to 4 leaves via 16x 800G links. Shallow buffers are optimal here; AI fabrics rely on endpoint congestion control, not network buffering.
*   **Storage/Frontend Leaf (12x 7280R3A):** 36x400G. Jericho2C+ deep buffers are critical at the leaf to absorb TCP incast from compute nodes writing to storage. 
*   **Storage Spine (2x 7800R4 modular):** Jericho3 VOQ architecture prevents head-of-line blocking and absorbs massive parallel filesystem bursts natively.
*   **OOB Management (10x 720XP):** 48x1G + 4x25G uplinks for out-of-band access. 

**Congestion & Traffic Management**
*   **RoCEv2 & Congestion Control:** PFC guarantees lossless transport by pausing traffic per priority class. ECN marks packets preemptively before buffers fill. DCQCN on the NICs responds to ECN by throttling injection rates, ensuring PFC is rarely triggered.
*   **Elephant Flows:** Tomahawk 5 (7060X6) Dynamic Load Balancing (DLB) detects flow state and dynamically re-routes GPU elephant flows across equal-cost paths to prevent hash polarization and link saturation.
*   **Failure Domains:** The rail-optimized design creates 8 isolated backend planes. A spine failure degrades throughput only on one specific GPU rank (1/8th capacity), leaving the other 7 rails untouched.
*   **Telemetry:** CloudVision uses streaming telemetry and LANZ (Latency Analyzer) to detect queue microbursts. ECN marking rates and PFC Tx/Rx frames are continuously monitored to identify congested flows, while optical telemetry detects sub-second link flaps.

**Key Traffic Flows**
*   **GPU-to-GPU Collective Path (All-Reduce):** Server 1 (GPU 1) -> 400G DAC/AOC -> Backend Leaf (Rail 1) -> 800G -> Backend Spine (Rail 1) -> 800G -> Backend Leaf (Rail 1) -> 400G -> Server 2 (GPU 1). Completely bypasses CPU/Frontend.
*   **Checkpoint-to-Storage Path:** Server CPU NIC -> Frontend Leaf (7280R3A) -> Storage Spine (7800R4) -> Storage Node. Deep buffers on the R-series absorb the N:1 incast when 256 servers write checkpoints simultaneously. 

**Top 3 Risks**
1.  **PFC Deadlocks:** Misconfigured QoS trust boundaries can cause cascading pause frames, halting the cluster. Mitigated by strict DSCP/PFC watchdog timers.
2.  **Optical Power Draw & Heat:** 800G transceivers at this density require strict thermal validation; cooling failures will cause automated laser shutdowns.
3.  **Hash Polarization:** Even with DLB, identical entropy in un-optimized AI collective jobs can collide. Proper NIC tuning and RoCEv2 header randomization are required.