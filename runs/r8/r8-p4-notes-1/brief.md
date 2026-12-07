Here is the end-to-end network design for your primary and DR data centers.

*   **Design Philosophy:** A simple, resilient Layer 3 leaf-spine topology in the primary DC, using EVPN-VXLAN for flexible Layer 2/3 workload placement, connecting to a collapsed DR site.

### Sites and Tiers
*   **Primary Site (DC1):**
    *   **Spine Tier:** 2x **7060X5 (32x400G)**. High-radix, shallow buffer switches acting as the L3 core.
    *   **Border/WAN Leaf Tier (MLAG Pair 1):** 2x **7280R3 (32x400G + 48x100G)**. Deep buffer nodes handling ISP edge routing, firewall connectivity, and WAN/DCI links.
    *   **Compute Leaf Tier (MLAG Pair 2):** 2x **7050X3 (48x25G + 8x100G)**. Cost-effective, standard Top-of-Rack access for servers.
    *   **Security Edge:** 2x Next-Gen Firewalls (Active/Standby) attached to the Border Leaves.
    *   **Out-of-Band Management:** 1x **720XP (48x1G PoE + 4x25G)**.
*   **DR Site (DC2):**
    *   **Collapsed Leaf/Border Tier:** 2x **7280R3 (32x400G + 48x100G)**. A single MLAG pair handling WAN termination, local routing, and DR server access (deep buffers absorb WAN latency/incast).
    *   **Out-of-Band Management:** 1x **720XP (48x1G PoE + 4x25G)**.

### Redundancy and Inter-Site Links
*   **Intra-DC1 Connectivity:** 100G links from each leaf to each spine. Compute leaves and Border leaves use MLAG with dual 100G peer links for Layer 2 multi-homing.
*   **WAN Link (DC1 to DC2):** Dual 10G or 100G (depending on leased line budget) terminated on the 7280R3s across sites. Deep buffers prevent packet drops during heavy burst DR replication.
*   **Internet Edge:** Two distinct ISPs terminate onto the DC1 Border 7280R3s. Firewalls sit "inline" or on a routing stick behind these border leaves to inspect ingress/egress traffic.

### Routing and Overlay
*   **Underlay:** eBGP IPv4 underlay. Every spine and leaf pair is in its own private AS. This provides rapid convergence and simple ECMP.
*   **Overlay:** MP-BGP EVPN with VXLAN encapsulation. This extends Layer 2 stretch (if needed for legacy DR apps) and provides distributed Anycast gateway routing for VMs without spanning tree.
*   **External Routing:** Border 7280R3s run eBGP peering with ISPs (receiving default or partial routes, leveraging FlexRoute) and advertise a default route into the DC underlay via the firewalls.

### Key Traffic Flows
*   **North-South (User to App):** Inbound from ISP → DC1 Border Leaf (7280R3) → Firewall (inspection) → Border Leaf → Spine (7060X5) → Compute Leaf (7050X3) → Server.
*   **East-West (Storage/App to DR):** DC1 Server → Compute Leaf → Spine → Border Leaf → WAN Link → DC2 Collapsed Leaf (7280R3) → DR Server. (7280R3 buffers absorb the speed mismatch between 100G DC core and slower WAN link).

### Risks and Mitigations
*   **WAN Over-subscription:** DR backups replicating across the WAN can easily saturate the inter-site link. *Mitigation:* The 7280R3 VOQ (Virtual Output Queuing) architecture handles congestion gracefully, but QoS policies should be applied to prioritize application heartbeats over bulk storage replication.
*   **Firewall Bottleneck:** If internal DC East-West traffic is accidentally routed through the perimeter firewalls, it will choke them. *Mitigation:* Ensure EVPN distributed routing handles all internal VLAN-to-VLAN traffic natively on the Arista leaves, reserving the firewall strictly for external/untrusted traffic.