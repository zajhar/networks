*   **Sites:** Main Data Centre (Main DC) and Disaster Recovery (DR) Site.
*   **Main DC Spines:** 2x 7060X5 (32x400G) forming the high-speed backbone.
*   **Main DC Compute Leaves:** 1x MLAG pair of 7050X4 (48x25G + 8x400G) for server connectivity.
*   **Main DC Border/WAN Leaves:** 1x MLAG pair of 7280R3 (32x400G + 48x100G) for deep-buffer DCI and firewall handoff.
*   **Main DC Internet Edge:** 1x HA pair of Firewalls (generic) connected to Border Leaves, with 2x distinct ISP uplinks.
*   **DR Site Leaves:** 1x MLAG pair of 7280R3 acting as a collapsed core and WAN edge.
*   **Inter-site Links:** 100G WAN links connecting the Main DC Border Leaves directly to the DR Site Leaves.
*   **Key Flow 1 (Internet/North-South):** Inbound from ISPs -> Firewalls -> Main DC Border Leaves -> Main DC Spines -> Compute Leaves.
*   **Key Flow 2 (DR Replication):** Main DC Compute Leaves -> Main DC Spines -> Main DC Border Leaves -> 100G WAN -> DR Site Leaves.