%% R1: Open Connect PoP with massive N-S video egress (deep buffer OCA leaves, VOQ spines).
%% R2: Peering edge for heavy IXP/transit BGP peering (FlexRoute).
%% R3: Strict separation from AWS control plane via Direct Connect to PoP spine.
%% R4: Studio media production fabric (low-latency E-W, shallow buffer X-Series).
%% R5: Accurate Arista platforms (7800R3, 7280R3, 7060X5, 7050X4) with silicon justification.
%% R6: End-to-end traffic flows (AWS control -> OCA, OCA video -> ISP, Studio E-W).
%% R7: Management via CloudVision, AVD GitOps, gNMI streaming telemetry.
%% R8: BoM table, Top 3 risks, and Day-2 operations panels.
%% PLAN: External zone (Internet/AWS) spans the top. Two main sites below: Open Connect PoP (Col 0) and Studio Production (Col 1).
%% PLAN: PoP uses exclusively R-series (deep buffer, VOQ, AlgoMatch) to handle egress microbursts and speed mismatches.
%% PLAN: Studio uses X-series (Tomahawk/Trident, shallow buffer) for low-latency east-west render flows via EVPN-VXLAN.
%% PLAN: Ops band at the bottom links via gNMI to the fabrics for real-time microburst detection and AVD GitOps rendering.
title "Content Provider: Open Connect Egress & Media Production" sub="Arista R-Series deep buffer for video egress, X-Series low-latency EVPN for studio, AVD GitOps"
tiers ext:"External & Cloud" edge:"Peering Edge" spine:"Spine" leaf:"Leaf" svc:"Services"
site net "Internet & Cloud" at=0,0 span=2 kind=zone tone=slate
  ext: svc isp "Transit ISPs" internet | svc ixp "Global IXPs" internet | svc aws "AWS Region" cloud
end
site pop "Open Connect PoP" at=0,1 tone=blue
  edge:  pair pe "Peering edge" 7280R3A badge=FlexRoute,RPKI
  spine: pair sp "PoP spine" 7800R3 badge=VOQ,Jericho2
  leaf:  pair ocal "OCA leaves" 7280R3 x4 badge=DeepBuffer
  svc:   svc ocs "Open Connect" cdn x100
  pe == sp "400G L3LS"
  sp == ocal "400G SR"
  ocal == ocs "LACP LAG"
end
site stu "Studio Production" at=1,1 tone=teal
  spine: pair sp "Studio spine" 7060X5 badge=LowLatency
  leaf:  pair cml "Media leaves" 7050X4 x2 | pair sml "Storage leaves" 7050X4
  svc:   svc rend "Render nodes" server x50 | svc store "Media storage" storage x10
  mesh spine -- leaf "400G EVPN"
  cml -- rend "25G"
  sml == store "100G"
end
site ops "Operations & Telemetry" at=0,2 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps" service | svc tel "gNMI Collector" database
end
net.isp -p- pop.pe "Transit 400G"
net.ixp -p- pop.pe "Peering 400G"
net.aws -w- pop.sp "AWS DX 100G"
ops.cvp .. pop "gNMI"
ops.cvp .. stu "gNMI"
flow ctrl "AWS Control Plane" tone=teal: net.aws > pop.sp > pop.ocal > pop.ocs
flow vid "Video Egress" tone=purple: pop.ocs > pop.ocal > pop.sp > pop.pe > net.ixp
flow media "Studio Render E-W" tone=blue: stu.rend > stu.cml > stu.sp > stu.sml > stu.store
panel bom "Bill of Materials" table: Role | Model | Qty | Silicon Justification
  row: Peering Edge | 7280R3A | 2 | FlexRoute / full internet tables
  row: PoP Spine | 7800R3 | 2 | Jericho2 VOQ / egress microbursts
  row: OCA Leaf | 7280R3 | 8 | Deep buffer / incast absorption
  row: Studio Spine | 7060X5 | 2 | Tomahawk4 / low latency E-W
  row: Studio Leaf | 7050X4 | 4 | Trident4 / EVPN, dense 25G/100G
panel risks "Top 3 Architectural Risks"
  - "Massive egress microbursts dropping video frames" @pop.sp
  - "Fast-spine to slow-OCA port speed mismatch incast" @pop.ocal
  - "East-west render latency impacting media production" @stu.sp
panel day2 "Day-2 Operations"
  - "CloudVision streaming telemetry catches VOQ microbursts in real-time"
  - "Hitless EOS Smart System Upgrades eliminate single points of failure"
  - "AVD + Git CI/CD renders configs for strict peering policies and RPKI"
