* **Sites:** 2 Regional Data Centers (DC1, DC2), 2 Edge PoPs (Edge1, Edge2).
* **DC1 & DC2 Tiers (Redundant pairs per site):**
  * **Spine:** 2x 7800R3 (Deep buffer managing massive storage/video incast).
  * **WAN/Peering Edge:** 2x 7280R3 (FlexRoute for global Internet routing).
  * **Storage Leaf:** 2x 7280R3 (Deep buffer for object storage bulk transfers).
  * **Compute/GPU Leaf:** 2x 7060X5 (Low-latency/high-radix for transcoding, queues, metadata).
  * **Management:** 1x 720XP (Out-of-band access, CloudVision telemetry clusters).
* **Edge1 & Edge2 Tiers:**
  * **CDN Delivery Edge:** 2x 7280R3 (Deep buffer for streaming egress and cache attachment).
* **Inter-site Links:**
  * **DCI (DC1-DC2):** 400G via WAN Edges for bulk storage replication.
  * **DC to Edge:** 400G for CDN origin pull.
* **Flow 1 (Upload-to-Publish):** User $\rightarrow$ DC WAN Edge $\rightarrow$ Compute Leaf (Queue/GPU Transcode) $\rightarrow$ Storage Leaf (Object Storage) $\rightarrow$ DCI (Replication to DC2).
* **Flow 2 (Playback):** Viewer $\rightarrow$ Edge PoP (Cache hit) OR Edge PoP $\rightarrow$ DC WAN Edge $\rightarrow$ Storage Leaf (Origin pull) $\rightarrow$ Edge PoP $\rightarrow$ Viewer.
* **Architecture:** EVPN-VXLAN segmentation (VRFs for ingest/delivery), BGP routing, CloudVision (automation, LANZ congestion telemetry). Regional failure containment via independent DC fault domains.