# Brief (context for all research/synthesis agents)

Product: Lucidchart/Excalidraw-like web app dedicated to NETWORK diagrams (and more).
Differentiators: built-in database of Arista devices (7800R3, 7280R3, 7060X5, 7050X4 ...), interface/port mapping for some devices.
Canvas: custom solution on top of React Flow (xyflow) JSON schema (nodes with position x/y, parentId groups, edges with handles).
Goal: an AI agent (Vercel AI SDK + Gemini) that turns a prompt into a good-looking, readable network diagram.

Pain points the owner observed:
1. Coding agents push toward "validate everything with code" -> many repair loops; the longer/more multi-step the generation, the dumber the LLM output.
   Leaving more to the "compiler" that post-processes LLM output made results worse.
   More steps (e.g. fetching skills/tools) was worse than a big rich master prompt up-front.
2. Diagrams look ugly/unreadable after compiling LLM JSON -> app. The LLM "draws" nicely when asked for an image, but not via JSON.
3. Pixel coordinates are bad; row/column grid placement worked best so far, but limits interesting diagrams.
4. Wants a layout "engine" that lets the LLM plan and place the whole diagram well; style nodes (color highlight), groups, etc.
5. Open question: should the LLM follow an algorithm (e.g. tiered network layout) or have total freedom?

Test prompts:
P1 (Netflix): high-level network architecture on Arista hardware/EOS/CloudVision; split-plane: north-south video egress from Open Connect PoPs, IXP + transit BGP peering, strict separation from AWS control plane via Direct Connect, optional east-west studio media fabric. Tiers: peering edge, core/spine, OCA leaf, studio. Platforms 7800R3, 7280R3, 7060X5/7050X4. Deep-buffer R-series vs X-series. eBGP L3LS underlay, EVPN-VXLAN or SR, RPKI, graceful shutdown, LACP LAGs to OCAs, hitless upgrades. Day-2: CloudVision, AVD GitOps, gNMI/OpenConfig telemetry. Plus BoM table, end-to-end flow AWS control-plane request -> OCA stream -> ISP, top 3 risks.
P2 (YouTube-style): 10M daily uploads, 5M concurrent viewers. Separate upload ingress, processing queues, transcoding/GPU workers, metadata services, object storage, origin delivery, CDN/edge, management. Two regional DCs + two edge PoPs. Distinguish latency-sensitive app traffic vs bulk video transfer, storage replication, streaming egress. R vs X series by role. Routing, segmentation, congestion visibility, failure containment, regional recovery. Upload-to-publish flow and viewer-to-edge playback flow separately. CloudVision, automation, telemetry, BoM, three risks. "Compact, editable hierarchical diagram with direct straight connections and clearly labelled representative service groups."
