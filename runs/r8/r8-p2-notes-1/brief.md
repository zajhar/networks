### Architecture & Topology
*   **2 Regional Data Centers (DCs):** High-capacity spine-leaf architecture handling metadata, GPU-accelerated transcoding, and origin object storage.
*   **2 Edge PoPs:** Distributed CDN delivery, internet peering, and localized upload ingest.

### Device Roles, Hardware Selection & BoM
*   **DC Spines & DCI (2x 7800R3 per DC):** Evaluated X-Series vs. R-Series; selected R-Series (Jericho2, deep buffer, VOQ) because spine tiers must broker massive bulk transfers between storage and WAN without head-of-line blocking. 
*   **Storage & Origin Leaves (4x 7280R3 per DC):** Deep buffer fixed switches. Mandatory to absorb TCP microbursts during extreme fan-in from distributed transcoder arrays writing bulk video segments.
*   **GPU, Transcode & App Leaves (12x 7060X5 per DC):** Shallow buffer (Tomahawk4) X-Series provides high radix and ultra-low latency for processing queues, API gateways, and GPU-to-GPU IPC.
*   **Edge & Peering Routers (2x 7280R3A per PoP):** Combines FlexRoute for full Internet BGP tables with deep buffers to stream smoothly across varying consumer internet speeds.
*   **Out-of-Band Management (2x 720XP per site):** Dedicated management plane.

### Network Design, Routing & Segmentation
*   **Inter-site Links:** 4x 400G (1.6 Tbps) DC-to-DC for continuous global storage replication; 2x 400G (800 Gbps) DC-to-Edge for origin delivery. 
*   **Routing & Overlay:** eBGP underlay. EVPN-VXLAN overlay segregates traffic into distinct VRFs: `Upload-Ingress`, `App-Meta`, `Transcode-GPU`, `Storage-Origin`, and `Public-Delivery`.
*   **Congestion & Automation:** CloudVision provisions zero-touch deployment and consumes high-frequency LANZ (Latency Analyzer) telemetry for real-time microburst visibility.
*   **Failure Containment:** Fault domains are restricted to individual PoPs/DCs using BGP local-as features. Regional recovery relies on Anycast routing shifting traffic to the surviving DC.

### Critical Traffic Flows
*   **Upload-to-Publish:** User securely connects to Edge PoP (7280R3A) → Encapsulated into EVPN `Upload` VRF across WAN → DC App Leaf (7060X5) → Queuing Service → Transcoder GPUs. Encoded resolutions are bulk-written to Storage Leaf (7280R3), and the metadata DB marks the video "published."
*   **Viewer-to-Edge Playback:** Viewer hits Anycast IP at the nearest Edge PoP. On cache hit, the 7280R3A streams directly to the user. On cache miss, the PoP pulls from DC Origin Storage. Deep buffers at the Storage Leaf and Edge Router prevent drops when transitioning from 400G DC links to 10Mbps mobile consumer links.

### Architectural Risks
*   **Storage Incast Drops:** Thousands of GPU transcoding workers completing segments concurrently and writing to object storage will cause microbursts; mitigated explicitly by R-Series VOQ architectures.
*   **Elephant vs. Mice Collisions:** High-volume storage replication (elephant flows) can starve latency-sensitive metadata API calls (mice flows); mitigated by QoS priority queuing and overlay VRF separation.
*   **WAN Saturation on Regional Failure:** Losing a DC forces millions of edge cache-misses to cross the global WAN to the surviving origin; mitigated by massive 400G backbone sizing and aggressive localized CDN caching.