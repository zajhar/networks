**Sites & Logical Zones**
*   **Main Data Centre (MDC):** Primary compute and routing core.
*   **DR Site:** Small disaster recovery location.
*   **Internet Edge:** Secure perimeter for external access.

**Main Data Centre (MDC) Tiers**
*   **Spine Tier:** 2x 7060X5 (Active/Active). Acts as the aggregation point and WAN/Edge transit.
*   **Leaf Tier:** 4x 7050X3, configured as 2 MLAG pairs for compute access redundancy.

**DR Site Tiers**
*   **Collapsed Core/Leaf:** 2x 7050X3, configured as 1 MLAG pair. 

**Internet Edge & WAN**
*   **Firewalls:** 1x HA pair of generic firewalls (Active/Standby).
*   **ISPs:** 2x diverse ISP links terminating on the firewall pair.
*   **WAN Link:** 10G/100G point-to-point link connecting the MDC Spines directly to the DR Leaf pair.

**Key End-to-End Flows**
*   **User Traffic (Inbound):** ISP → Firewalls → MDC Spines → MDC Leaf MLAG pair → MDC Compute.
*   **DR Replication:** MDC Compute → MDC Leaf MLAG pair → MDC Spines → WAN Link → DR Leaf MLAG pair → DR Storage/Compute.