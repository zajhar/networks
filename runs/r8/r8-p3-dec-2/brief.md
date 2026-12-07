*   **Backend Leaf (Rail-Optimized):** 32x 7060X6 (8 rails, 4 switches per rail). Chosen for shallow-buffer, high-radix Tomahawk5 low-latency performance. 
*   **Backend Spine:** 16x 7060X6 (non-blocking 1:1 scale-out).
*   **Storage Core:** 2x 7800R4. Chosen for Jericho3 deep buffers and VOQ to absorb massive parallel filesystem checkpoint incasts.
*   **Frontend Leaf:** 8x 7050X4 (for job scheduling and general cluster access).
*   **OOB Mgmt:** 8x 720XP.
*   **RoCEv2 Control:** PFC enforces lossless priority classes, ECN marks early congestion, and DCQCN throttles host NIC transmission rates.
*   **Elephant Flow Load Balancing:** Dynamic Load Balancing (DLB) on 7060X6 prevents hash collisions on heavily utilized uplinks.
*   **Failure Domains:** Rail isolation ensures a backend leaf failure drops only one GPU per node; training continues using the remaining 7 rails.
*   **Telemetry:** CloudVision LANZ streams microburst data; instantaneous state-streaming detects link flaps and grey failures.
*   **Flow 1 (GPU Collective):** Source GPU -> Backend Rail Leaf (7060X6) -> Backend Spine -> Target Rail Leaf -> Target GPU.
*   **Flow 2 (Storage Checkpoint):** Server Storage NIC -> Storage Core (7800R4) -> Parallel File System (PFS) nodes.
*   **Risk 1:** PFC deadlocks causing cascading fabric pauses.
*   **Risk 2:** High 400G/800G transceiver failure rates disrupting collectives.
*   **Risk 3:** Misconfigured DCQCN parameters causing severe throughput degradation.