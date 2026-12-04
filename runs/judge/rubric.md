### 5.2 LLM judge

- **Judges:** 2 independent fresh subagents per prompt, one `sonnet` and one `opus`. Neither has seen any generation prompt.
- **Inputs:**
  - the user prompt
  - the checklist from §6
  - the screenshots for that prompt, all variants and reps, **renamed to random ids** (`A7`, `K2`, ...) and shuffled
  - for checklist items not legible in the image, the `final.dsl` file under the same random id. The judge is told to prefer the image and use the DSL only to resolve tiny text.
- **Tasks:**
  1. **Checklist scoring** per image: each item 0, 1 or 2, with a 1-line justification.
  2. **Four 1-5 scales:**
     - *Readability*: can an engineer read it in 30 s?
     - *Technical correctness*: platform-role fit and protocols as a senior Arista SE would judge them.
     - *Prompt fidelity*.
     - *Aesthetics*: alignment, balance, colour discipline.
  3. **Rank all images** for the prompt from best to worst overall (forced ranking; pairwise-style ordering is more reliable than absolute scores).
- **Output:** JSON `{ id: { checklist: {P1-01: 2, ...}, scales: {...}, notes }, ranking: [...] }`.
- **Agreement:** report Spearman ρ between the two judges' rankings and the share of checklist items where they agree. If ρ < 0.5, add a third judge (opus) and use the median.

### 5.3 Composite and decision

```
Coverage   = sum(checklist items)/max                    (judge mean of 2 judges, 0..1)
Tech       = (scales.technical - 1)/4                     (0..1)
Read       = (mean(scales.readability, scales.aesthetics) - 1)/4
Lint       = lintScore/100
Q          = 0.35*Coverage + 0.25*Tech + 0.25*Read + 0.15*Lint
Efficiency = Q / costIndex  (costIndex = tokens_run / mean(tokens_V1))
```

- **Winner:** the variant with the highest median Q per prompt. A more expensive variant beats V1 only if `Q ≥ 1.10 x Q(V1)` in ≥ 2 of 3 replicates **for both prompts**.
- **Tie or ambiguity:** pick V1 (or V1r if H5 holds).
- **Also report** per-hypothesis tables (§3) and 2-3 annotated screenshots per variant showing typical failure modes.

---

## 6. Rubric checklists (derived from the prompts)

Each item is scored **0 = absent or wrong, 1 = partial or implicit, 2 = clear and correct**. Items marked **(A)** are also computed automatically from IR/AppDiagram as a cross-check on the judge.

### 6.1 P1 - Netflix / Open Connect on Arista

**Architecture and content**
- **P1-01** Peering edge tier present, with IXP and transit as **separate** external entities connected by BGP peering links.
- **P1-02** Open Connect PoP shown, with OCA appliances as a **representative** node (x N), not enumerated.
- **P1-03** Core/spine tier present between the peering edge and the OCA leaves.
- **P1-04** OCA leaf tier present, and leaf-to-OCA links are marked as **LACP LAG** (label or LAG style).
- **P1-05** AWS control plane is a **separate zone or plane**, reachable only via a **Direct Connect** link. No data-path edges run from AWS straight to OCAs or peering. Separation is visually obvious.
- **P1-06** Studio east-west media fabric is shown **and marked optional** (dashed, tag or caption).
- **P1-07** **Split-plane** is visible: north-south egress vs control plane (and east-west studio) are distinguishable by zone, colour or legend.
- **P1-08 (A)** Platform mapping is plausible:
  - 7800R3 (or 7280R3) at the peering edge or core
  - 7280R3 at the PoP edge or OCA leaf
  - 7060X5 or 7050X4 in the studio and/or as shallow-buffer leaf/spine
  - **no X-series at the Internet peering edge**
- **P1-09** R-series vs X-series distinction is visible on the canvas (badge such as "deep buffer/VOQ", tone, or legend) and justified in a note or the BoM (FlexRoute, full tables, microbursts, speed mismatch).
- **P1-10** Underlay **eBGP L3LS** is indicated, plus the overlay choice (**EVPN-VXLAN and/or SR**) and where it applies.
- **P1-11** **RPKI** and **BGP graceful shutdown** are mentioned at peering. **Hitless upgrades** (SSU/ISSU or drain) are mentioned.
- **P1-12** Day-2: **CloudVision**, **AVD/GitOps**, **gNMI/OpenConfig telemetry** are shown (management band or panel), with management/telemetry links styled differently (dotted).
- **P1-13 (A)** **BoM** table: model, role, qty (≥ 4 rows), using catalog SKUs only.
- **P1-14 (A)** **End-to-end flow** AWS control-plane request -> (DX) -> core -> OCA -> peering edge -> ISP. The steps are numbered, in order, and follow existing links.
- **P1-15 (A)** **Exactly 3 risks**, each with an Arista-specific mitigation.
- **P1-16 (A)** No invented SKUs. All devices that should be Arista have catalog models.

**Readability (shared, also used for P2)**
- **RD-01 (A)** No overlapping nodes or notes. No node sits outside its group.
- **RD-02** Tiers or zones read in one direction. Same-tier nodes are aligned and redundant pairs sit side by side.
- **RD-03 (A)** Few crossings (≤ 0.1 per edge outside declared meshes). Any remaining crossings are near-perpendicular.
- **RD-04 (A)** Labels are short (edge ≤ 18 chars) and legible at 100% zoom. There are no paragraphs on the canvas.
- **RD-05** A legend or consistent encoding exists: every colour or dash style used means one thing.
- **RD-06 (A)** Visible device count ≤ 25, with repeats collapsed into representatives with counts.
- **RD-07** BoM, risks and notes sit **beside** the topology (panels) and do not interrupt it.
- **RD-08** The flow path can be traced without detours: the badges' reading order is monotone.
- **RD-09** A title is present, and groups have meaningful labels.

### 6.2 P2 - YouTube-style platform

**Architecture and content**
- **P2-01 (A)** **Two regional DCs** shown as site containers, laid out **mirrored or identically**.
- **P2-02 (A)** **Two edge PoPs** shown as site containers.
- **P2-03 (A)** All 8 service groups present as **labelled representative** nodes or groups: upload ingress, processing queues, transcoding/GPU workers, metadata services, object storage, origin delivery, CDN/edge delivery, management. Score 2 = 8/8, 1 = 6-7, 0 = ≤ 5.
- **P2-04 (A)** R vs X by role is plausible:
  - deep-buffer R-series at the DC edge/DCI, PoP edge (streaming egress) and storage leaf
  - X-series (7060X5/7050X4) for compute/GPU and app leaf/spine
  - the evaluation is stated (note or BoM column)
- **P2-05** Traffic classes are distinguished: **latency-sensitive app**, **bulk video transfer**, **storage replication**, **streaming egress**. At least 3 distinct, legend-backed link styles or classes.
- **P2-06** **Storage replication between the two DCs** is shown as an explicit link.
- **P2-07** **Routing and segmentation** are stated (e.g. eBGP underlay, EVPN VRFs per traffic class or zone) and visible as zones or labels.
- **P2-08** **Congestion visibility, failure containment and regional recovery** are each addressed (telemetry such as LANZ/gNMI, failure-domain boundaries, DR or failover path).
- **P2-09 (A)** **Upload-to-publish flow**: numbered, separate from playback, roughly user -> ingress -> queue -> transcode -> storage/metadata -> publish/origin.
- **P2-10 (A)** **Viewer-to-edge playback flow**: numbered, separate, roughly viewer -> PoP/CDN -> (miss) -> origin -> storage.
- **P2-11** **CloudVision, automation (AVD/CI) and telemetry** are present.
- **P2-12 (A)** **Network BoM** table with catalog SKUs, role and qty, plus **explicit sizing assumptions** (10M uploads/day, 5M concurrent viewers converted to bandwidth or port counts).
- **P2-13 (A)** **Exactly 3 risks** with mitigations.
- **P2-14** **"Compact, editable, hierarchical, direct straight connections":** a clear top-down or left-right hierarchy, mostly straight edges (few bends), compact canvas (no huge empty areas), service groups labelled. Score 0 if it is a sprawling or orthogonal-maze layout.
- **P2-15 (A)** No invented SKUs.

**Readability:** RD-01..RD-09 as in §6.1. For P2, RD-08 applies to **both** flows.

**Max scores:** P1 = 16 + 9 items = 50 points. P2 = 15 + 9 items = 48 points. Coverage = points / max.

---

## 7. What would change the recommendation
