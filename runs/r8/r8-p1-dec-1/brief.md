*   **Open Connect PoP Site (North-South Video Egress)**
    *   Peering Edge: 2x 7280R3A (36x400G), deep-buffer/FlexRoute for full BGP tables, RPKI, and IXP/Transit.
    *   PoP Spine: 2x 7800R3 (≤576x400G), Jericho2 VOQ preventing congestion from egress microbursts.
    *   OCA Leaves: 4x 7280R3 (32x400G+48x100G) in MLAG pairs, deep buffers handling fast-spine to slow-OCA speed mismatches.
*   **Studio Production Site (East-West Media)**
    *   Studio Spines: 2x 7060X5 (32x400G), shallow-buffer Tomahawk4 for low-latency routing.
    *   Media Leaves: 4x 7050X4 (48x25G+8x400G) in MLAG pairs for fast east-west render flows.
*   **Links & External Connectivity**
    *   AWS Direct Connect: Redundant 100G links entering PoP Spines for control-plane isolation.
    *   PoP Spine to Edge/Leaves: 400G eBGP L3LS underlay with Segment Routing.
    *   Peering to ISPs: 100G/400G LACP LAGs.
    *   Management: Out-of-band CloudVision instance (AVD GitOps, gNMI telemetry for microbursts). 
*   **Key End-to-End Flows**
    *   *Control Flow:* AWS Direct Connect → PoP Spine → OCA Leaf → Open Connect Appliance (instructions received).
    *   *Video Flow:* OCA (massive egress) → OCA Leaf → 400G PoP Spine → 7280R3A Peering Edge → IXP/Transit ISP → Consumer. 
    *   *Studio Flow:* Media Leaf → Studio Spine → Media Leaf (EVPN-VXLAN optimized low-latency render path).