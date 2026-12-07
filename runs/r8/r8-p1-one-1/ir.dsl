%% R1: Open Connect massive N-S video egress with strict AWS control plane separation.
%% R2: Peering edge (7800R3) and core/spine (7280R3) using deep-buffer VOQ for microbursts and full tables.
%% R3: OCA leaf (7050X4) and Studio fabric (7060X5) using shallow-buffer X-Series.
%% R4: BoM table, Day-2 operations, top 3 architectural risks + mitigations, end-to-end flows.
%% PLAN: 3-column layout. Column 0: AWS and Studio media production (East-West focus).
%% PLAN: Columns 1 & 2: Open Connect PoP West and East (mirrored) sitting under the Internet/IXP zone.
%% PLAN: Global tiers align the architecture: External > Peering Edge > Spine/Core > Leaf > Services.
%% PLAN: Two distinct flows map the AWS control-plane signaling down to the OCA, and the massive video egress up to the ISP.

title "Netflix Open Connect & Studio Architecture" sub="Arista eBGP L3LS, Segment Routing, RPKI, Deep-Buffer Egress & EVPN Studio"
tiers ext:"External & Cloud" peer:"Peering Edge" spine:"Spine / Core" leaf:"Leaf" svc:"Endpoints & Caches"

site aws "AWS Control Plane" at=0,0 kind=zone tone=amber
  ext: svc cpl "AWS Region" cloud sub="Direct Connect"
end

site net "Internet & Transit" at=1,0 span=2 kind=zone tone=slate
  ext: svc ix "Global IXPs" internet | svc tr "Tier-1 Transit" internet | svc isp "Eyeball ISPs" user
  ix -- isp "Peering"
end

site studio "Studio Media Production" at=0,1 tone=purple
  spine: pair ssp "Media Spine" 7060X5 badge=LowLatency
  leaf:  pair slf "Studio Leaf" 7050X4 badge=EVPN
  svc:   svc rnd "Render Farm" gpu x40 | svc edit "Post-Production" server x20
  ssp == slf "eBGP 400G"
  slf -- rnd "25G"
  slf -- edit "25G"
end

site w "Open Connect PoP West" at=1,1 tone=blue
  peer:  pair pe "Peering Edge" 7800R3 badge=FlexRoute
  spine: pair sp "PoP Spine" 7280R3 badge=VOQ,AlgoMatch
  leaf:  pair ol "OCA Leaf" 7050X4
  svc:   svc oca "Open Connect Caches" cdn x100
  pe == sp "SR-MPLS 400G"
  mesh spine -- leaf "eBGP 400G"
  ol == oca "LACP 2x100G"
end

site e "Open Connect PoP East" at=2,1 like=w

site ops "CloudVision & Operations" at=0,2 span=3 kind=band tone=teal
  svc: svc cvp "CloudVision" controller | svc avd "AVD GitOps" service | svc gts "gNMI Telemetry" database
end

aws.cpl -w- studio.ssp "AWS DX 100G"
aws.cpl -w- w.pe "AWS DX 100G"
aws.cpl -w- e.pe "AWS DX 100G"
net.ix -p- w.pe "N x 100G/400G"
net.tr -p- w.pe "N x 400G"
net.ix -p- e.pe "N x 100G/400G"
net.tr -p- e.pe "N x 400G"
ops.cvp .. w "gNMI/OC"
ops.cvp .. e "gNMI/OC"
ops.cvp .. studio "gNMI/OC"

flow ctrl "AWS Control Signal" tone=amber: aws.cpl > w.pe > w.sp > w.ol > w.oca
flow vid "OCA Video Egress" tone=purple: w.oca > w.ol > w.sp > w.pe > net.ix > net.isp

panel bom "Bill of Materials" table: Role | Model | Qty | Justification
  row: Peering Edge | 7800R3 | 4 | Deep buffer, FlexRoute for full internet tables
  row: Core/Spine | 7280R3 | 4 | VOQ & AlgoMatch for egress microbursts/speed mismatch
  row: OCA Leaf | 7050X4 | 4 | Shallow buffer, dense 100G for LACP cache connectivity
  row: Studio Spine | 7060X5 | 2 | Low latency, high radix X-Series for east-west media

panel risks "Top 3 Architectural Risks"
  - "Massive egress microbursts dropping video frames (Mitigated by 7280R3/7800R3 VOQ deep buffers)" @w.sp
  - "Peering route leaks or hijacks (Mitigated by RPKI ROV and strict AlgoMatch ACLs)" @w.pe
  - "AWS Direct Connect isolation failure (Mitigated by dedicated VRFs and Segment Routing isolation)" @aws.cpl

panel day2 "Day-2 Operations & Scale"
  - "Hitless EOS upgrades (Smart System Upgrade) eliminate single points of failure"
  - "AVD (Arista Validated Design) and GitOps CI/CD pipelines render and deploy configs at scale"
  - "OpenConfig/gNMI streaming telemetry catches microbursts and degraded paths in real time"
  - "BGP Graceful Shutdown handles IXP maintenance without interrupting live video streams"
