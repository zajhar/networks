### Open Connect PoP (N-S Video Egress)
*   **Peering Edge:** Arista **7800R3** modular systems. Powered by Jericho2 silicon, these handle massive BGP tables via FlexRoute and strict ingress filtering via AlgoMatch. The deep buffer architecture and Virtual Output Queuing (VOQ) perfectly absorb egress microbursts when scaling down from 400G spine links to 10G/100G IXP/transit peering links. 
*   **OCA Leaf:** Arista **7280R3** fixed switches. Deep buffers handle the severe speed mismatches between high-speed NVMe Open Connect Appliances (OCAs) and outbound network paths, eliminating head-of-line blocking during heavy burst reads. OCAs connect via LACP LAGs for link-level redundancy.
*   **AWS Control Edge:** Dedicated **7280R3** pairs terminate AWS Direct Connect, physically isolating the control plane from the OCA data plane.

### Studio Media Production (E-W Low Latency)
*   **Media Spine:** Arista **7060X5**. Shallow-buffer Tomahawk4 silicon provides high-radix, non-blocking 400G interconnects with ultra-low latency.
*   **Media Leaf:** Arista **7050X4**. Trident4 silicon provides feature-rich host connectivity for render farms and editing workstations where high throughput and low latency supersede buffer depth.
*   **OOB Management:** Arista **720XP** out-of-band switches at all sites.

### Routing, Resiliency, and Operations
*   **Underlay/Overlay:** Global eBGP L3LS underlay. Open Connect uses Segment Routing (SR-TE) for granular egress traffic engineering to optimal ISP peers. Studio media relies on EVPN-VXLAN for seamless MAC/IP subnet mobility across editing bays.
*   **Peering Resiliency:** BGP RPKI validation prevents route hijacks. BGP Graceful Shutdown communities enable clean traffic draining prior to maintenance. EOS Smart System Upgrade (SSU) provides hitless software updates without dropping video flows.
*   **Day-2 Scale:** Fully automated via Arista Validated Designs (AVD) using a GitOps CI/CD pipeline. CloudVision Portal (CVP) ingests gNMI/OpenConfig streaming telemetry (VOQ depths, optic health, BGP state) to instantly alert on microbursts or degraded ISP paths.

### Hardware BoM
| Role | Family/SKU | Count per PoP/Site | Justification |
| :--- | :--- | :--- | :--- |
| Peering Edge | 7800R3 | 2 | Deep buffer, Jericho2, FlexRoute for full internet tables |
| OCA/DCI Leaf | 7280R3 | 4-16 | Deep buffer, VOQ for speed mismatch/bursts |
| Studio Spine | 7060X5 | 2-4 | Low-latency Tomahawk4, high-radix 400G |
| Studio Leaf | 7050X4 | 10+ | Trident4 compute edge |
| OOB Mgmt | 720XP | 2+ | Management plane access |

### Traffic Flows
1.  **Video Delivery:** AWS control plane authenticates the user and signals the OCA via the Direct Connect **7280R3**. The OCA retrieves the video and streams N-S via the OCA **7280R3** leaf $\rightarrow$ **7800R3** Peering Edge $\rightarrow$ IXP $\rightarrow$ Consumer ISP.
2.  **Studio Production:** Rendering node retrieves uncompressed media. E-W flow stays entirely within the X-Series shallow-buffer fabric (**7050X4** $\rightarrow$ **7060X5** $\rightarrow$ **7050X4**) for minimal frame latency.

### Top 3 Architectural Risks & Mitigations
1.  **Risk:** Massive N-S microbursts dropping packets during speed-stepdown to ISPs. 
    *   **Mitigation:** R-Series (Jericho2) VOQ architecture ensures packets are buffered at ingress, eliminating tail-drops and head-of-line blocking.
2.  **Risk:** Peering route leaks or hijacks degrading subscriber video quality.
    *   **Mitigation:** Strict RPKI enforcement and AlgoMatch ACLs on the 7800R3 edge drop invalid prefixes in hardware at line rate.
3.  **Risk:** Human error during massive PoP scaling causing blast-radius outages.
    *   **Mitigation:** AVD GitOps enforces infrastructure-as-code syntax validation; CloudVision enables automated EOS configuration rollbacks upon failure detection.