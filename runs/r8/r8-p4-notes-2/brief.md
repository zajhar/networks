Here are the architectural notes for the drafter to create the diagram. 

**Global Network Architecture**
*   **Design Paradigm:** Spine-leaf topology with EVPN-VXLAN overlay.
*   **Routing Underlay/Overlay:** eBGP IPv4 underlay for loop-free multi-pathing; MP-BGP EVPN for Layer 2 extension and Layer 3 multi-tenancy.
*   **Out-of-Band Management (Both sites):** 1x **720XP (48x1G PoE + 4x25G)** per site for dedicated management access.

**Site 1: Primary Data Center**
*   **Internet/WAN Edge Tier:** 2x **7280R3 (32x400G + 48x100G)**. 
    *   *Role:* Terminates dual ISPs and the DR WAN link. 
    *   *Reasoning:* Deep buffer and FlexRoute capabilities to handle full Internet routing tables and absorb bursty WAN traffic.
*   **Security Tier:** 2x 3rd-Party Firewalls (High Availability pair). Sandwiched between the Edge routers and Spines to inspect North-South traffic.
*   **Spine Tier:** 2x **7060X5 (32x400G)**.
    *   *Role:* Core backbone of the DC.
    *   *Reasoning:* Low latency, shallow buffer, high radix for dense 100G downlinks to leaves.
*   **Leaf Tier:** 4x **7050X3 (48x25G + 8x100G)** deployed as two MLAG pairs. 
    *   *Role:* Top-of-Rack (ToR) compute and storage connectivity.
    *   *Reasoning:* Cost-effective trident-based 25G host connectivity with 100G uplinks.

**Site 2: DR Data Center**
*   **Collapsed Edge/Leaf Tier:** 2x **7280R3 (32x400G + 48x100G)** deployed as one MLAG pair.
    *   *Role:* Acts as both the WAN termination point and the server leaf for the DR footprint. 
    *   *Reasoning:* Deep buffer is mandatory for WAN impedance matching, while providing high-speed ports for DR compute nodes. 

**Redundancy & Inter-Site Links**
*   **Intra-Site Redundancy:** MLAG configured on all leaf pairs and edge pairs to provide active/active Layer 2 host/firewall connections via LACP.
*   **Spine-Leaf Links:** 100G redundant uplinks from each leaf to both spines.
*   **WAN Link:** 10G or 100G point-to-point (or MPLS L2VPN/L3VPN) circuit connecting Site 1 Edge (7280R3) to Site 2 Collapsed Leaf (7280R3).

**Critical Traffic Flows**
*   **Inbound North-South (Internet to App):** User traffic enters via ISP $\rightarrow$ Primary DC Edge (7280R3) $\rightarrow$ inspected by Firewalls $\rightarrow$ routed to Spines (7060X5) $\rightarrow$ encapsulated via VXLAN $\rightarrow$ sent to the target Leaf (7050X3) $\rightarrow$ Compute Host.
*   **East-West Storage Replication (DC1 to DC2):** Primary Host $\rightarrow$ Primary Leaf (7050X3) $\rightarrow$ Primary Spine (7060X5) $\rightarrow$ Primary Edge (7280R3) $\rightarrow$ across the WAN $\rightarrow$ DR Collapsed Leaf (7280R3) $\rightarrow$ DR Storage Host. Deep buffers on the 7280R3s prevent microburst drops across the WAN bottleneck.

**Design Risks & Mitigations**
*   **Risk:** The DR site is highly condensed (a single MLAG pair). A simultaneous failure of both 7280R3s drops the entire site.
    *   *Mitigation:* Ensure diverse power distribution and maintain rigid software upgrade procedures (upgrading one MLAG peer at a time).
*   **Risk:** Firewall bottleneck. Routing all inter-VLAN traffic through the edge firewalls will choke performance.
    *   *Mitigation:* Enforce inter-VLAN routing at the Leaf EVPN Anycast Gateway for trusted East-West traffic, restricting firewall inspection to strict North-South (Internet/DMZ) boundaries.