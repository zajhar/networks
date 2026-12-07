%% R1: Main Data Centre (MDC) with 2 spines and 4 leaves (2 MLAG pairs)
%% R2: Small DR site with a collapsed core/leaf MLAG pair
%% R3: Internet edge with an HA firewall pair and dual ISPs
%% R4: WAN link directly connecting MDC spines to DR leaves
%% R5: Complete flows showing user inbound and DR replication paths
%% PLAN: Top macro row (0) holds the Internet zone spanning both columns.
%% PLAN: Main DC goes in row 1, col 0; DR site in row 1, col 1 for a short horizontal WAN link.
%% PLAN: Tiers align across sites: edge (Firewalls), spine (MDC Spines), leaf (MDC & DR leaves), svc (Compute).
%% PLAN: X-series SKUs: 7060X5 for MDC Spines, 7050X3 for all leaves/collapsed cores.
title "Small Enterprise Network: Primary & DR" sub="L3 Spines, MLAG Leaves, Collapsed DR over WAN"
tiers ext:"External" edge:"Internet Edge" spine:"Spine" leaf:"Leaf" svc:"Workloads"
site net "Internet & carriers" at=0,0 span=2 kind=zone tone=slate
  ext: svc usr "Users" user | svc isp "Dual ISPs" internet
  usr -- isp "HTTPS"
end
site mdc "Main Data Centre" at=0,1 tone=blue
  edge:  svc fw "HA Firewalls" firewall
  spine: pair sp "Spine" 7060X5
  leaf:  pair cl1 "Compute Leaf A" 7050X3 | pair cl2 "Compute Leaf B" 7050X3
  svc:   svc cmp "Compute nodes" server x40
  fw -- sp "10G"
  mesh spine -- leaf "100G"
  cl1 == cmp "25G"
  cl2 == cmp "25G"
end
site dr "DR Site" at=1,1 tone=teal
  leaf:  pair cl "Collapsed Leaf" 7050X3
  svc:   svc cmp "DR Workloads" server x10
  cl == cmp "25G"
end
net.isp -p- mdc.fw "Transit"
mdc.sp -w- dr.cl "WAN 100G"
flow user "User Inbound" tone=red: net.usr > net.isp > mdc.fw > mdc.sp > mdc.cl1 > mdc.cmp
flow repl "DR Replication" tone=purple: mdc.cmp > mdc.cl2 > mdc.sp > dr.cl > dr.cmp
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: MDC Spine | 7060X5 | 2 | Core routing & aggregation
  row: MDC Leaf | 7050X3 | 4 | Compute access, MLAG
  row: DR Collapsed | 7050X3 | 2 | DR compute access, MLAG
panel risks "Top 3 risks"
  - "Firewalls are inline for all external traffic; scale for peak" @mdc.fw
  - "Single WAN link fate-sharing between MDC and DR" @dr.cl
  - "DR site collapsed design lacks dedicated spine tier isolation"
panel day2 "Day-2 operations"
  - "CloudVision for config management and MLAG hitless upgrades"
  - "Streaming telemetry for proactive latency monitoring"
