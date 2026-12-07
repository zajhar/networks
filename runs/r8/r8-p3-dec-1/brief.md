*   **Site:** 1 AI Data Center.
*   **Backend Fabric:** 2-tier non-blocking Clos. Inter-tier links at 800G, host downlinks at 400G.
*   **Backend Spines:** 8x 7800R4 (Deep VOQ buffer absorbs RoCEv2 incast; massive 800G radix).
*   **Backend Leaves:** 16x 7060X6 (Shallow buffer, ultra-low latency Tomahawk5). Rail-optimized: 8 rails, 2 leaves/rail.
*   **Storage Fabric:** 8x 7280R3 leaves, 2x 7800R4 spines (Deep buffers handle massive parallel FS read/write bursts).
*   **Frontend Fabric:** 8x 7050X4 leaves for job scheduling/CPU access.
*   **OOB Management:** 8x 720XP.
*   **RoCEv2:** DSCP-based QoS, PFC for lossless classes, ECN/DCQCN for congestion signaling.
*   **Load Balancing:** Dynamic Load Balancing (DLB) on leaves monitors link quality to distribute elephant flows evenly.
*   **Telemetry:** CloudVision LANZ tracks microbursts; gNMI streaming telemetry isolates optic/link flapping.
*   **GPU-to-GPU Flow:** Server GPU(n) -> Rail(n) 7060X6 Leaf -> 7800R4 Spine -> Rail(n) 7060X6 Leaf -> Target GPU(n).
*   **Checkpoint Flow:** Server CPU NIC -> 7050X4 Leaf -> Storage 7800R4 Spine -> 7280R3 Leaf -> Parallel FS Node.
*   **Risk 1:** PFC deadlocks causing fabric-wide congestion collapse.
*   **Risk 2:** Minor link flapping disrupting time-sensitive NCCL ring collective synchronization.
*   **Risk 3:** Hash polarization if DLB is misconfigured on heavy elephant flows.