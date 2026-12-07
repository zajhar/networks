%% R1: Split-plane architecture: massive N-S Open Connect video egress + E-W Studio production.
%% R2: Deep-buffer R-series (7800R3/7280R3) with FlexRoute/VOQ/AlgoMatch for peering and OCA.
%% R3: Shallow-buffer X-series (7060X5/7050X4) with EVPN-VXLAN for low-latency studio media.
%% R4: Strict separation of AWS control plane via dedicated 7280R3 Direct Connect leaves.
%% R5: Day-2 ops (CloudVision, AVD, telemetry), top risks, hardware BoM, and end-to-end flow panels.
%% PLAN: External transit/cloud zone on top row.
%% PLAN: Row 1 split: Open Connect PoP (col 0-1) for N-S video, Studio Media (col 2) for E-W rendering.
%% PLAN: Tiers global alignment ensures Peering Edge sits above Fabric Spine, mirroring their topological roles.
%% PLAN: Bottom management band captures AVD GitOps, CloudVision, and OOB telemetry for all domains.
title "Streaming Provider: Open Connect PoP & Studio Production" sub="Arista eBGP L3LS, R-Series egress, X-Series EVPN-VXLAN studio, AVD GitOps"
tiers ext:"External / Cloud" peer:"Peering Edge" spine:"Fabric Spine" leaf:"Leaf" svc:"Endpoints"
site net "Internet & Transit" at=0,0 span=2 kind=zone tone=slate
  ext: svc ixp "IXP Peering" internet | svc isp "Global Transit" internet | svc aws "AWS Cloud" cloud
end
site oc "Open Connect PoP" at=0,1 span=2 tone=blue
  peer: pair pe "Peering Edge" 7800R3 badge=FlexRoute,AlgoMatch
  leaf: pair awsl "AWS Control Leaf" 7280R3 | pair ocal "OCA Leaf" 7280R3 badge=VOQ,DeepBuffer
  svc:  svc oca "Open Connect Appliances" cdn x40
  pe == awsl "100G"
  pe == ocal "400G SR-TE"
  ocal == oca "LACP 100G"
end
site std "Studio Media" at=2,1 tone=purple
  spine: pair sp "Media Spine" 7060X5
  leaf:  pair ml "Media Leaf" 7050X4
  svc:   svc rnd "Render Farm" server x120 | svc edt "Editing Bays" user x50
  sp == ml "400G"
  ml -- rnd "EVPN 100G"
  ml -- edt "25G"
end
site ops "Management & Telemetry" at=0,2 span=3 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps" service | svc tel "gNMI / OpenConfig" database | dev oob "OOB Mgmt" 720XP x6
end
net.ixp -p- oc.pe "100G"
net.isp -p- oc.pe "400G"
net.aws -p- oc.awsl "Direct Connect"
ops.cvp .. oc "gNMI telemetry"
ops.cvp .. std "gNMI telemetry"
flow vid "AWS Control -> OCA -> ISP" tone=red: net.aws > oc.awsl > oc.pe > oc.ocal > oc.oca > oc.ocal > oc.pe > net.isp
flow ew "Studio E-W Render" tone=purple: std.rnd > std.ml > std.sp > std.ml > std.edt
panel bom "Hardware Bill of Materials" table: Role | Model | Qty | Why
  row: Peering Edge | 7800R3 | 2 | Deep buffer, Jericho2, FlexRoute
  row: OCA / AWS Leaf | 7280R3 | 16 | Deep buffer, VOQ microbursts
  row: Studio Spine | 7060X5 | 2 | Shallow buffer, low-latency Tomahawk4
  row: Studio Leaf | 7050X4 | 12 | High-radix EVPN-VXLAN compute edge
  row: OOB Mgmt | 720XP | 6 | Out-of-band management access
panel risks "Top 3 Architectural Risks"
  - "Massive N-S egress microbursts during cache step-down" @oc.pe
  - "BGP route leaks degrading subscriber video quality" @oc.pe
  - "Human error during massive PoP scale-out" @ops.avd
panel day2 "Day-2 Operations & Resiliency"
  - "R-Series VOQ prevents head-of-line blocking on egress"
  - "RPKI and BGP Graceful Shutdown for clean traffic draining"
  - "AVD GitOps pipeline enforces infra-as-code syntax validation"
  - "EOS SSU (Smart System Upgrade) for hitless software updates"
