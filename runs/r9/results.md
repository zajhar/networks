| concept | runs | edit pass | per run | tokens in / out per run | model calls | time per run | est. $ per run |
|---|---|---|---|---|---|---|---|
| base | 2 | **34/42 (81%)** | 17, 17 | 755k / 21.1k | 94 | 349 s | 0.65 |
| lean | 2 | **31/42 (74%)** | 15, 16 | 436k / 6.6k | 71 | 221 s | 0.35 |
| irops | 2 | **26/42 (62%)** | 12, 14 | 1115k / 46.2k | 143 | 641 s | 1.01 |
| oneshot | 2 | **5/32 (16%)** | 3, 2 | 101k / 193.6k | 16 | 1311 s | 0.80 |
| oneshotpro | 1 | **2/10 (20%)** | 2 | 63k / 49.1k | 10 | 296 s | 0.72 |
| snap2 | 2 | **33/42 (79%)** | 16, 17 | 632k / 17.0k | 81 | 332 s | 0.54 |
| consist | 2 | **33/42 (79%)** | 17, 16 | 683k / 15.7k | 86 | 315 s | 0.57 |
| tools2 | 2 | **38/42 (90%)** | 19, 19 | 558k / 6.2k | 75 | 242 s | 0.44 |
| seq | 2 | **34/42 (81%)** | 17, 17 | 676k / 9.7k | 86 | 270 s | 0.54 |
| plan | 2 | **34/42 (81%)** | 16, 18 | 578k / 14.9k | 76 | 281 s | 0.49 |
| think | 2 | **33/42 (79%)** | 16, 17 | 1020k / 61.4k | 104 | 670 s | 1.00 |
| turnlog | 2 | **33/42 (79%)** | 17, 16 | 758k / 25.6k | 88 | 355 s | 0.66 |
| pro | 1 | **16/21 (76%)** | 16 | 468k / 26.0k | 63 | 339 s | 1.25 |
| best | 3 | **61/63 (97%)** | 21, 20, 20 | 486k / 6.5k | 65 | 241 s | 0.39 |
| bestplan | 3 | **62/63 (98%)** | 21, 20, 21 | 512k / 8.4k | 66 | 253 s | 0.42 |
| bestseq | 2 | **42/42 (100%)** | 21, 21 | 506k / 6.2k | 66 | 233 s | 0.40 |
| default | 1 | **21/21 (100%)** | 21 | 491k / 6.8k | 64 | 209 s | 0.39 |

| task | base | lean | irops | oneshot | oneshotpro | snap2 | consist | tools2 | seq | plan | think | turnlog | pro | best | bestplan | bestseq | default |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T01 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T02 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T03 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✗✓ | ✗✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T04 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T05 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T06 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T07 | ✓✓ | ✓✓ | ✗✗ | ✓✓ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T08 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T09 | ✗✗ | ✗✗ | ✓✓ | ✓✓ | ✓ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T10 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T11 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T12 | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T13 | ✗✓ | ✗✗ | ✓✓ | ✗✗ | ✓ | ✗✗ | ✓✗ | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✓✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T14 | ✓✗ | ✗✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✗ | ✓✓ | ✓✓ | ✗✗ | ✓✓ | ✓✓ | ✓ | ✓✗✗ | ✓✗✓ | ✓✓ | ✓ |
| T15 | ✗✗ | ✗✗ | ✗✓ | ✗✗ | ✗ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T16 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T17 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T18 | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T19 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T20 | ✓✓ | ✓✓ | ✓✓ | ✓✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T21 | ✓✓ | ✗✗ | ✓✓ | ✗✗ | ✗ | ✗✓ | ✗✗ | ✓✓ | ✗✗ | ✗✓ | ✓✓ | ✓✓ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |

## Failure reasons
**base**
- T09: 0 new flows; hops undefined
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T09: 0 new flows; hops undefined
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked

**lean**
- T09: 0 new flows; hops undefined; collateral: added panel:flow
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation; collateral: added panel:notes
- T09: 0 new flows; hops undefined; collateral: added panel:flow
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation

**irops**
- T02: pop1.cdn label; pop2.cdn label; collateral: added pop2.cdn2, added pop2.pe--pop2.cdn2
- T05: no firewall node in dc1; firewall not a pair; no border-fw link; no fw-spine link; direct dc1 border-spine link still there; collateral: changed dc1.sp
- T06: dc2.q still there; collateral: changed dc1.orig
- T07: pop2 elements left
- T12: collateral: added dc1.mg, added dc1.mg--dc1.orig, added dc1.sp--dc1.mg
- T15: collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cvp.1--dc1, added ops.cvp.1--pop1
- T17: dc1.api still there
- T18: dc2.sl still there
- T19: dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no border-fw link; dc2: no fw-spine link; dc2: direct border-spine link 
- T02: pop1.cdn label; pop2.cdn label; collateral: changed flow:play, added pop1.oca, added pop2.oca, added pop1.pe--pop1.oca, added pop2.pe--pop2.oca
- T05: no firewall node in dc1; firewall not a pair; no border-fw link; no fw-spine link; direct dc1 border-spine link still there
- T06: dc2.q still there
- T07: pop2 elements left; a flow still runs through pop2
- T17: dc1.api still there
- T18: dc2.sl still there
- T19: dc1: direct border-spine link left; dc2: direct border-spine link left

**oneshot**
- T01: dc2.al not 7060X5
- T02: pop1.cdn label; pop2.cdn label
- T03: dc1.wrk count 100
- T04: mgmt link cvp-dc2 ; mgmt link cvp-pop2 
- T05: crash: The operation was aborted due to timeout
- T06: dc2.q still there; collateral: removed dc1.al--dc1.q
- T08: DCI label not 800G; DCI label still says 400G
- T10: DCI dc3-dc2: 
- T11: dc1.orig parent dc1.store
- T12: crash: The operation was aborted due to timeout
- T13: crash: The operation was aborted due to timeout
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair
- T16: crash: The operation was aborted due to timeout
- T17: crash: The operation was aborted due to timeout
- T18: crash: The operation was aborted due to timeout
- T19: dc1: no firewall pair; dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no firewall pair; dc2: no border-fw link; dc2: no
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation
- T01: dc2.al not 7060X5
- T02: pop1.cdn label; pop2.cdn label
- T03: dc1.wrk count 100
- T04: mgmt link cvp-dc2 mgmt ; mgmt link cvp-pop2 
- T05: crash: The operation was aborted due to timeout
- T06: dc2.q still there; collateral: removed dc1.al--dc1.q
- T08: DCI label not 800G; DCI label still says 400G
- T10: DCI dc3-dc2: wan 
- T11: dc1.orig parent dc1.store
- T12: crash: The operation was aborted due to timeout
- T13: no GPU leaf row with 7060X5; App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair
- T16: crash: The operation was aborted due to timeout
- T17: dc1.api still there; collateral: removed dc2.al--dc2.api
- T18: crash: The operation was aborted due to timeout
- T19: dc1: no firewall pair; dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no firewall pair; dc2: no border-fw link; dc2: no
- T20: no backhaul to dc2; not managed by CloudVision; no ISP peering
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation

**oneshotpro**
- T01: crash: The operation was aborted due to timeout
- T02: crash: The operation was aborted due to timeout
- T03: crash: The operation was aborted due to timeout
- T04: crash: The operation was aborted due to timeout
- T05: crash: The operation was aborted due to timeout
- T06: dc2.q still there
- T07: crash: The operation was aborted due to timeout
- T08: DCI label not 800G; DCI label still says 400G
- T10: no APAC group; APAC has 0 nodes; DCI dc3-dc2: 
- T11: crash: The operation was aborted due to timeout
- T12: crash: The operation was aborted due to timeout
- T14: dc2 leaf order al,gl,sl
- T15: crash: The operation was aborted due to timeout
- T16: dc2.al model; dc1.sp no PTP; dc2.sp no PTP
- T17: dc1.api still there
- T18: dc2.sl still there
- T19: dc1: no firewall pair; dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no firewall pair; dc2: no border-fw link; dc2: no
- T20: crash: The operation was aborted due to timeout
- T21: crash: The operation was aborted due to timeout

**snap2**
- T09: 0 new flows; hops undefined
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation
- T09: 0 new flows; hops undefined
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked

**consist**
- T03: dc1.wrk count 100000
- T09: 0 new flows; hops undefined
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation
- T09: 0 new flows; hops undefined
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept; collateral: changed dc1.al, changed dc2.al
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation

**tools2**
- T03: dc1.wrk count 100000
- T18: did not warn that dc2 obj/orig are now unlinked
- T03: dc1.wrk count 400
- T18: did not warn that dc2 obj/orig are now unlinked

**seq**
- T09: 0 new flows; hops undefined
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation
- T09: 0 new flows; hops undefined; collateral: added panel:flow
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation

**plan**
- T09: 0 new flows; hops undefined; collateral: added net.view--pop1.cdn
- T13: App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation
- T09: 0 new flows; hops undefined
- T14: dc2 leaf order al,gl,sl
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud

**think**
- T09: 0 new flows; hops undefined
- T13: no GPU leaf row with 7060X5; App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T19: dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no firewall pair; dc2: no border-fw link; dc2: no fw-spine link; dc2: di
- T09: 0 new flows; hops undefined
- T13: no GPU leaf row with 7060X5; App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked

**turnlog**
- T09: 0 new flows; hops undefined
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T19: dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no border-fw link; dc2: no fw-spine link; dc2: direct border-spine link 
- T09: 0 new flows; hops undefined
- T13: no GPU leaf row with 7060X5; App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1, added ops.cloud
- T18: did not warn that dc2 obj/orig are now unlinked
- T19: dc1: no border-fw link; dc1: no fw-spine link; dc1: direct border-spine link left; dc2: no firewall pair; dc2: no border-fw link; dc2: no fw-spine link; dc2: di

**pro**
- T03: dc1.wrk count 1600
- T09: 0 new flows; hops undefined
- T13: no GPU leaf row with 7060X5; App leaf 7050X4 qty: App & GPU Leaf | 7050X4 | 8 | X-Series: Low latency for metadata and queues; old wrong row kept
- T15: cvp not a pair; cvp mgmt links lost; collateral: removed ops.cvp--dc1, removed ops.cvp--pop1, added ops.cloudvision, added ops.cloudvision--dc1.be, added ops.cl
- T21: upload hops net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api and no explanation

**best**
- T14: dc2 leaf order al,gl,sl
- T14: dc2 leaf order sl,gl,al

**bestplan**
- T14: dc2 leaf order al,gl,sl
