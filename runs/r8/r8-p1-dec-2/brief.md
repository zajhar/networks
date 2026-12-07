*   **Sites:** Open Connect PoP, Studio Production, AWS Region
*   **Open Connect PoP Tiers (eBGP L3LS Underlay):**
    *   **Peering Edge:** 2x 7280R3A (Active/Active, Jericho2, FlexRoute for full internet tables, RPKI, AlgoMatch)
    *   **Core/Spine:** 2x 7800R3 (Modular, VOQ deep-buffer to absorb massive N/S egress microbursts)
    *   **OCA Storage Leaf:** 4x 7280R3 (2 MLAG pairs, LACP to OCAs, deep buffers for 400G-to-25G speed mismatches)
*   **Studio Production Tiers (EVPN-VXLAN):**
    *   **Spine:** 2x 7060X5 (Tomahawk4 shallow-buffer, low-latency E/W fabric)
    *   **Media Leaf:** 4x 7050X4 (Trident4, high radix)
*   **Links:**
    *   Peering Edge to IXP/Transit ISPs: Multiple 400G eBGP links
    *   PoP Core to AWS Direct Connect: 100G links (Strict control plane separation)
    *   Management: All Arista nodes link to CloudVision (AVD GitOps, gNMI streaming telemetry)
*   **Key End-to-End Flows:**
    *   **Control/Manifest:** AWS Region -> Direct Connect -> PoP Core -> OCA Storage Leaf -> OCA Node
    *   **Massive Video Egress:** OCA Node -> OCA Storage Leaf -> PoP Core -> Peering Edge -> IXP/Transit -> End User