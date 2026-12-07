* **Sites:** Regional Data Centers (RDC1, RDC2) and Edge Locations (PoP1, PoP2).
* **Edge PoP Architecture (per PoP):**
  * Internet Edge & CDN Leaf: 2x 7280R3 (deep buffer for streaming egress bursts, peering, and upload ingress).
* **RDC Architecture (per site):**
  * Spine: 2x 7800R3 (modular deep buffer for core routing, DCI, and mixing compute/storage traffic).
  * Compute & GPU Leaf: 2x 7050X4 (shallow buffer, high radix for latency-sensitive metadata, queues, and GPU transcoding).
  * Storage & Origin Leaf: 2x 7280R3 (deep buffer to absorb microbursts from bulk video object storage).
  * OOB Management: 2x 720XP (connecting to CloudVision for telemetry/automation).
* **Inter-site Links:**
  * RDC1 to RDC2 DCI: 400G (heavy storage replication).
  * RDCs to PoP WAN: 100G (origin-to-edge cache fill).
* **Key End-to-End Flows:**
  * **Upload-to-Publish:** User connects to PoP (7280R3) -> routed via WAN to RDC Compute Leaf (7050X4) for processing queues and GPU transcoding -> saved to Storage Leaf (7280R3).
  * **Viewer Playback:** Viewer hits PoP (7280R3) CDN. On cache miss, traffic traverses 100G WAN to RDC Storage/Origin Leaf (7280R3) to fetch bulk video, populates edge cache, and streams to viewer.