%% PLAN: National ISP + CDN. Internet/peering zone spans the top; 6 metro PoPs and 2 core DCs side by side in one macro row; ops band at the bottom.
%% Shared tiers so all 8 sites align: edge (peering / DC border), core (P routers / spines), agg (aggregation / leaves), acc (access / services).
%% PoPs are like= clones of PoP Warsaw: 7280R3 peering (FlexRoute), 7800R3 core P, 7280R3 aggregation, cache cluster on a 7050X4 leaf.
%% DCs: 7280R3 border + DCI, 7060X5 spines, 7050X4 compute leaves, 7280R3 storage leaves. SR-MPLS backbone chains PoPs to both DCs.
%% Flows: subscriber video from the local cache; subscriber to cloud app in DC1 across the backbone.
title "National ISP + CDN: 6 metro PoPs, 2 core DCs" sub="SR-MPLS backbone, BGP-free core, edge caches in every PoP, EVPN-VXLAN in the DCs, ~2.1M subscribers"
tiers ext:"Internet & peers" edge:"Peering / DC border" core:"Core / spine" agg:"Aggregation / leaf" acc:"Access / services"
site net "Internet, IXPs & transit" at=0,0 span=8 kind=zone tone=slate
  ext: svc ix1 "IXP North" internet | svc ix2 "IXP South" internet | svc tra "Transit A" internet | svc trb "Transit B" internet | svc pni "Content PNIs" cloud | svc cld "Public clouds" cloud | svc ddos "Scrubbing center" firewall
end
site waw "PoP Warsaw" at=0,1 tone=blue
  edge: pair pe "Peering router" 7280R3 badge=FlexRoute,VOQ
  core: pair cr "Core P router" 7800R3
  agg:  pair ag "Metro aggregation" 7280R3 x3 | [cache "Edge cache" tone=purple: dev cl "Cache leaf" 7050X4, svc oca "Content caches" cdn x24, svc dns "DNS resolvers" service x4]
  acc:  svc bng "BNG cluster" router x4 badge=IPoE,CGNAT | svc olt "OLT shelves" switch x60 | svc sub "FTTH subscribers" user sub="~350k homes"
  pe == cr "4x400G"
  cr == ag "4x400G"
  cr == cl "2x400G"
  cl -- oca "100G each"
  ag == bng "4x100G"
  ag -- olt "10G/100G"
  olt -- sub "XGS-PON"
end
site krk "PoP Krakow" at=1,1 like=waw
site gdn "PoP Gdansk" at=2,1 like=waw
site wro "PoP Wroclaw" at=3,1 like=waw
site poz "PoP Poznan" at=4,1 like=waw
site lod "PoP Lodz" at=5,1 like=waw
site dc1 "Core DC1 Warsaw" at=6,1 tone=green
  edge: pair be "Border leaf" 7280R3 badge=MACsec | dev dci "DCI router" 7280R3
  core: pair sp "Spine" 7060X5 | svc rr "Route reflectors" controller x2
  agg:  pair cl "Compute leaf" 7050X4 x4 | pair sl "Storage leaf" 7280R3 | pair svl "Service leaf" 7050X4
  acc:  [apps "VRF APPS" tone=green: svc web "Portal / API" service x40, svc bss "OSS / BSS" database x8] | [stor "Storage" tone=teal: svc san "Object storage" storage badge=4PB, svc bkp "Backup" storage] | [sec "VRF SEC" tone=red: svc fw "Firewall cluster" firewall x4, svc lb "Load balancers" service x4]
  be == sp "4x400G"
  mesh core -- agg "eBGP 2x400G"
  cl == apps "2x100G"
  sl == stor "4x100G"
  svl == sec "2x100G"
  dci == be "2x400G"
end
site dc2 "Core DC2 Katowice" at=7,1 like=dc1
site ops "Network operations" at=0,2 span=8 kind=band tone=amber
  acc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps" service | svc tel "gNMI / sFlow collectors" database x6 | svc noc "NOC dashboards" service | svc rad "RADIUS / AAA" database x4 | dev oob "OOB mgmt" 720XP x48
end
net.ix1 -p- waw.pe "4x100G"
net.ix1 -p- gdn.pe "2x100G"
net.ix2 -p- krk.pe "4x100G"
net.ix2 -p- wro.pe "2x100G"
net.tra -p- waw.pe "2x400G"
net.tra -p- poz.pe "2x400G"
net.trb -p- krk.pe "2x400G"
net.trb -p- lod.pe "2x400G"
net.pni -p- waw.pe "4x100G"
net.pni -p- wro.pe "4x100G"
net.cld -p- dc1.be "2x100G DX/ER"
net.cld -p- dc2.be "2x100G DX/ER"
net.ddos -p- dc1.dci "GRE return"
waw.cr -w- krk.cr "SR-MPLS 4x400G"
krk.cr -w- gdn.cr "SR-MPLS 2x400G"
gdn.cr -w- wro.cr "SR-MPLS 2x400G"
wro.cr -w- poz.cr "SR-MPLS 2x400G"
poz.cr -w- lod.cr "SR-MPLS 2x400G"
lod.cr -w- dc1.dci "SR-MPLS 4x400G"
dc1.dci -w- dc2.dci "DCI 8x400G"
waw.cr -w- dc1.dci "SR-MPLS 4x400G"
dc1.san >> dc2.san "Async replication"
dc1.rr ~~ waw.cr "iBGP RR"
dc2.rr ~~ lod.cr "iBGP RR"
ops.cvp .. dc1 "gNMI"
ops.cvp .. waw "gNMI"
flow vid "Video from edge cache" tone=purple: waw.sub > waw.olt > waw.ag > waw.cr > waw.cl > waw.oca
flow app "Subscriber to cloud app" tone=red: lod.sub > lod.olt > lod.ag > lod.cr > dc1.dci > dc1.be > dc1.sp > dc1.cl > dc1.web
panel bom "Bill of materials" table: Role | Model | Qty | Why
  row: Peering router | 7280R3 | 12 | FlexRoute full table, VOQ
  row: Core P | 7800R3 | 12 | modular 400G SR-MPLS
  row: Metro aggregation | 7280R3 | 36 | deep buffer, H-QoS
  row: Cache leaf | 7050X4 | 6 | dense 100G to caches
  row: DC border / DCI | 7280R3 | 6 | MACsec DCI, deep buffer
  row: DC spine | 7060X5 | 4 | 400G high radix
  row: DC leaves | 7050X4 / 7280R3 | 24 | compute / storage
  row: OOB | 720XP | 48 | management
panel risks "Top 3 risks"
  - "Backbone is a chain: a double cut isolates Lodz" @lod.cr
  - "Cache miss storms on live sport hit transit" @waw.oca
  - "CGNAT state on BNG limits failover" @waw.bng
panel day2 "Day-2 operations"
  - "SR-TE policies driven by sFlow/IPFIX peering analytics"
  - "RPKI ROV on all peering routers; CloudVision hitless upgrades"
  - "AVD renders 8 sites from one inventory; gNMI streaming telemetry"
