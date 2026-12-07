### Network Architecture: Global Video Delivery & Studio Production

**Architecture & Silicon Strategy**
This design bifurcates control/signaling (AWS) from massive data egress (Open Connect PoPs), alongside a segmented studio production fabric. 
*   **Open Connect PoP (N-S Heavy):** Requires deep-buffer, Virtual Output Queueing (VOQ) R-Series silicon. OCA servers push massive video egress that hits speed mismatches at the peering edge (e.g., 400G core to 10G/100G IXP peers). Jericho2 VOQ absorbs these microbursts without dropping frames. FlexRoute scales to full internet tables, and AlgoMatch provides line-rate ACLs.
*   **Studio Production (E-W Heavy):** Requires low-latency, shallow-buffer X-Series silicon (Tomahawk4/Trident4) for synchronous media editing and SMPTE 2110 workflows, where microsecond port-to-port latency supersedes buffer depth.

**Routing, Resiliency, & Operations**
*   **Routing:** eBGP L3LS underlay globally. Segment Routing (SR-MPLS) in the PoP for egress Traffic Engineering (TE) to IXPs. EVPN-VXLAN in the Studio for seamless L2 adjacency over an L3 spine.
*   **Peering & Edge Control:** BGP RPKI strict validation drops invalid ROAs. BGP Graceful Shutdown (GSHUT) allows clean traffic draining before maintenance.
*   **Resiliency:** OCAs dual-home via LACP LAGs. Arista Smart System Upgrade (SSU) and dynamic L3 ECMP isolate upgrades, eliminating single points of failure.
*   **Day-2 Ops:** GitOps-driven Arista Validated Design (AVD) pipeline pushes declarative configs to CloudVision (CVP). OpenConfig/gNMI streaming telemetry provides real-time visibility into VOQ drops, microbursts, and degraded optical paths.

**Traffic Flows**
1.  **Control:** User hits Netflix app -> AWS handles authentication/logic -> AWS directs client to optimal OCA. AWS control signals reach the PoP via AWS Direct Connect -> 7280R3 Edge -> 7280R3 OCA Leaf.
2.  **Video Egress:** OCA outputs video chunk -> 7280R3 OCA Leaf (buffers bursts) -> 7800R3 Peering Edge -> eBGP shortest/policy SR path -> IXP/Transit ISP -> End User.

**Hardware Bill of Materials**
| Role | Family/SKU | Purpose |
| :--- | :--- | :--- |
| **Peering / Core Spine** | 7800R3 | Massive N-S scale, full routing tables (FlexRoute), AlgoMatch edge ACLs. |
| **OCA Storage Leaf / DX Edge** | 7280R3 | Deep buffer/VOQ for OCA incast and egress speed mismatches. |
| **Studio Media Spine** | 7060X5 | High-radix, ultra-low latency Tomahawk4 for E-W fabric. |
| **Studio Media Leaf** | 7050X4 | Feature-rich Trident4 for studio workstation and render farm connectivity. |
| **OOB Management** | 720XP | Out-of-band telemetry and management network access. |

**Top 3 Architectural Risks & Mitigations**
*   **Risk:** Egress microbursts and speed mismatches causing frame drops and buffering stutter for end users. 
    *   **Mitigation:** 7800R3/7280R3 VOQ architecture ensures packets are buffered at the ingress leaf rather than congesting the egress peering links.
*   **Risk:** Peering route leaks or hijacks impacting global video availability.
    *   **Mitigation:** Strict RPKI route-origin validation on 7800R3 FlexRoute silicon, dynamically blocking invalid prefix advertisements at line rate.
*   **Risk:** Human error during manual configuration of massive, high-churn OCA deployments.
    *   **Mitigation:** Arista AVD abstracts complexity into CI/CD YAML data models, while CVP ensures state compliance and rolls back configuration drift instantly.