%% R1: Open Connect PoP with peering edge to ISPs and IXPs
%% R2: AWS control plane reached over Direct Connect
%% R3: optional studio media fabric
%% R4: DDoS scrubbing at the PoP edge
%% R5: BoM table, top risks and Day-2 operations
%% PLAN: Split-plane design. Row 0: Internet/IXP/ISP zone beside the AWS control-plane plane; row 1: Open Connect PoP beside the Direct Connect edge; row 2: studio fabric under the DX edge; ops band last.
%% Peering edge = 7800R3 (full tables via FlexRoute, AlgoMatch ACLs, VOQ deep buffer for egress microbursts and 400G-to-100G ISP speed mismatch).
%% OCA leaves = 7280R3 (deep buffer for incast/egress bursts toward LACP-bundled OCAs); PoP spine = 7060X5 (shallow, low latency, high radix, eBGP L3LS).
%% Control plane is isolated: AWS Direct Connect lands on a dedicated 7280R3A pair and reaches the PoP only via a separate control VRF.
%% Studio fabric is X-series (7060X5 spine, 7050X4 leaf) for low-latency east-west EVPN-VXLAN; optional and kept apart from video egress.
%% Flow: AWS control request -> Direct Connect -> PoP -> OCA -> video stream egress to the ISP. Ops band: CloudVision, AVD, gNMI.
title "Netflix: Open Connect PoP on Arista" sub="Split-plane: eBGP L3LS, EVPN-VXLAN for studio, RPKI + graceful shutdown at peering, LACP to OCAs"
tiers ext:"Internet / AWS" edge:"Peering / DX edge" spine:"Spine" leaf:"Leaf" svc:"OCA / studio"
site net "ISPs, IXPs & transit" at=0,0 kind=zone tone=slate
  ext: svc isp "Eyeball ISP" internet | svc ixp "IXP" cloud | svc tr "Transit" internet
end
site aws "AWS control plane" at=1,0 kind=plane tone=amber
  ext: svc api "Control APIs" cloud | svc dx "Direct Connect" cloud
  api -- dx "private VIF"
end
site pop "Open Connect PoP" at=0,1 tone=blue
  edge:  pair pe "Peering edge" 7800R3 badge=FlexRoute,AlgoMatch,VOQ
  spine: pair sp "PoP spine" 7060X5
  leaf:  pair ol "OCA leaf" 7280R3
  svc:   svc oca "Open Connect Appliances" server x400
  pe == sp "4x400G"
  mesh spine -- leaf "eBGP 2x400G"
  ol == oca "LACP 2x100G"
  svc: svc ddos "DDoS scrubbing" firewall
  pe -- ddos "scrub 2x100G"
end
site cp "Control-plane edge" at=1,1 tone=amber
  edge: pair dxe "DX edge" 7280R3A badge=MACsec
end
site studio "Studio media fabric (optional)" at=1,2 tone=purple
  spine: pair ssp "Studio spine" 7060X5
  leaf:  pair sl "Studio leaf" 7050X4
  svc:   svc ed "Edit / render" gpu x60 | svc ms "Media storage" storage
  mesh spine -- leaf "EVPN-VXLAN"
  sl == ed "2x100G"
  sl == ms "4x100G"
end
site ops "Management & telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps" service | svc tel "gNMI / OpenConfig" database | dev oob "OOB mgmt" 720XP x8
end
net.isp -p- pop.pe "IXP / PNI 100G"
net.ixp -p- pop.pe "IXP eBGP"
net.tr -p- pop.pe "Transit 2x100G"
aws.dx -- cp.dxe "DX 2x10G"
cp.dxe -w- pop.sp "Control VRF"
cp.dxe -- studio.ssp "Studio sync"
ops.cvp .. pop "gNMI"
ops.cvp .. cp "gNMI"
ops.cvp .. studio "gNMI"
flow ctl "AWS request to ISP stream" tone=red: aws.api > aws.dx > cp.dxe > pop.sp > pop.ol > pop.oca > pop.ol > pop.sp > pop.pe > net.isp
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: Peering edge | 7800R3 | 2 | full tables, VOQ, AlgoMatch
  row: OCA leaf | 7280R3 | 8 | deep buffer, 400G to 100G
  row: PoP spine | 7060X5 | 4 | low latency, high radix
  row: DX edge | 7280R3A | 2 | MACsec, control isolation
  row: Studio spine | 7060X5 | 2 | EVPN-VXLAN fabric
  row: Studio leaf | 7050X4 | 4 | 100G media hosts
  row: OOB | 720XP | 8 | management
panel risks "Top 3 risks"
  - "Egress microbursts overflow shallow buffers" @pop.ol
  - "Full-table or leak event at peering edge" @pop.pe
  - "Control-plane path couples DX to PoP" @cp.dxe
  - "Scrubbing capacity below attack peak" @pop.ddos
panel day2 "Day-2 operations"
  - "CloudVision change control, hitless EOS upgrades (SSU)"
  - "AVD + Git CI renders configs; gNMI/OpenConfig streaming"
  - "Telemetry alerts on microbursts and degraded paths"
panel notes "Design notes"
  - "R-series: peering, OCA leaf, DX edge; X-series: spine, studio"
  - "RPKI origin validation and graceful shutdown on all peers"
  - "Mitigations: VOQ buffers, max-prefix and RPKI, separate control VRF"
