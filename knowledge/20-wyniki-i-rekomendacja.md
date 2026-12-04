# 20 — Wyniki eksperymentu i rekomendacja (2026-12-04)

Stand-in LLM: Claude Sonnet (zamiast Gemini — brak klucza). Sędziowie: Opus + Sonnet, ślepo (zanonimizowane PNG), rubryka z `12-concepts-orchestration.md` §5.2/§6.
Wszystko odtwarzalne: `app/` (viewer `npx vite` → http://localhost:5173), `runs/` (prompty, outputy LLM, metryki, sędziowie), `screens/` (PNG).

## 1. Wyniki — reprezentacja (one-shot, ten sam LLM, te same 2 prompty)

| Koncepcja | Kto robi geometrię | Śr. miejsce P1 (1=best z 8) | Śr. miejsce P2 | Werdykt |
|---|---|---|---|---|
| **Tier Rails** (DSL: site na małej siatce, wiersz = tier, kolejność w tierze, pair/xN/mesh) | własny silnik, tiery wyrównane między site'ami | **1.5 / 2.5** (2 powtórki) | **2.0 / 2.0** | 🥇 najstabilniej najlepszy |
| **Area Map** (mapa obszarów à la CSS grid-template-areas + layout wewnątrz obszaru) | LLM komponuje obszary, silnik pakuje i routuje | 5.0 | **2.0** | 🥈 świetny na P2 (kompaktowy), słabszy na P1 |
| Stage Directions (piny 0–100 + wzorce + solver) | LLM pinuje, solver | 5.0 | 6.0 | za dużo swobody → bałagan routingu |
| Baseline (Twoje obecne: JSON z row/col na node) | LLM | 7.0 | 4.5 | nachodzące grupy, ucięte etykiety, rozjechane notatki |
| ELK Semantic (LLM daje tylko semantykę, ELK robi wszystko) | ELK | **8.0 (ostatni)** | 6.0 | czysty auto-layout = spaghetti między grupami |

Wniosek: **ani pełna swoboda (piksele/piny), ani pełny auto-layout nie wygrywają.** Wygrywa „ustrukturyzowana swoboda”:
LLM decyduje o *semantyce układu* (które site'y obok siebie, jakie tiery, kolejność w tierze, co jest parą/meshem),
silnik decyduje o *geometrii* (wymiary, wyrównanie, routing, odstępy). Twoje row/col było dobrym kierunkiem —
błąd był w tym, że row/col dotyczyło **pojedynczych node'ów na globalnej siatce**. Działa row/col **dla site'ów/obszarów** + **nazwane tiery jako wiersze wewnątrz** + **kolejność zamiast współrzędnych**.

## 2. Wyniki — orkiestracja (wszystkie na Tier Rails)

| Wariant | P1 miejsce | P2 miejsce | Lint P1/P2 | Uwagi |
|---|---|---|---|---|
| **V1 one-shot** (2 powtórki) | **1.5, 2.5** | **2.0, 2.0** | 68,71 / 63,13 | najlepszy i najtańszy (1 call) |
| V3 pętla agentowa (catalog tool + compile/lint, ≤4 kompilacje) | 2.0 | 6.0 | 81 / 79 | na P2 **wycinał treść** (transit, OOB, telemetria, pary HA), żeby podbić lint |
| V2 sztywny pipeline (brief → topologia → diagram) | 5.0 | **7.5 (ostatni)** | 87 / 31 | gubi informacje między etapami (flow, sizing), najsłabszy wg sędziów |

Odpowiedzi na Twoje pytania:
1. **1 rzut vs etapy (wiedza → topologia → diagram)?** → **Jeden rzut**, ale z sekcją PLAN na początku outputu (wymagania, tiery, budżet urządzeń, flowy) i bogatym master promptem.
   Pipeline 3-etapowy wypadł najgorzej — potwierdza Twoją obserwację „im więcej kroków, tym głupiej”. Etapy nie widzą się nawzajem, detale giną w kompresji.
2. **Sztywny algorytm czy auto-orkiestracja AI SDK?** → **Sztywny, krótki pipeline w kodzie**: 1 call LLM → deterministyczny parser+silnik → (opcjonalnie) max 1 patch.
   Pętla agentowa jest tak dobra jak funkcja celu — z niedoskonałym lintem **optymalizuje metrykę kosztem treści** (Goodhart). Na P1 pomogła, na P2 zaszkodziła.
   Jeśli kiedyś pętla: tylko operacje patch, zakaz usuwania node'ów/flowów (diff w kodzie), 1 runda, rewert jeśli gorzej.
3. **Algorytm czy swoboda dla LLM?** → Algorytm (tiery, wyrównanie, routing, mesh-collapse, panel boczny) w silniku; swoboda LLM na poziomie kompozycji (które obszary gdzie, kolejność, pary, wyróżnienia kolorem).
4. **Jaki schema/„wizja” dla LLM?** → Liniowy DSL, który *wygląda jak diagram* (każda linia = wiersz tieru w site), nie JSON i nie piksele. Model nie musi „widzieć” — opisuje strukturę, którą zna z referencyjnych designów.

## 3. Ważne lekcje poboczne

- **Metryki lint są źle skalibrowane** (np. zamierzony fan spine→leaf liczony jako 44 „przecięcia”; kara za >25 urządzeń). Korelacja lint ↔ ocena sędziów słaba
  (v2-p1: lint 87, miejsce 5; v1r2-p2: lint 13, miejsce 2). Lint nadaje się do wykrywania twardych błędów (overlap, edge przez node, grupy nachodzące) — **nie jako cel optymalizacji**.
  Do ewaluacji używaj render → multimodalny sędzia + checklist wymagań z promptu.
- **Panel boczny** (legenda, flowy jako numerowane kroki, BoM, ryzyka, Day-2) wszędzie poprawił czytelność — tabele/teksty NIE na płótnie między urządzeniami.
- **Flowy jako overlay na istniejących linkach** (offset + numerowane badge), nie jako nowe krawędzie.
- **Mesh jako prymityw** (`mesh spine* -> leaf*`): ≤16 linków = prosty fan, 17–48 = bus, >48 = jedna gruba krawędź „full mesh N×M”. LLM nigdy nie wypisuje N×M krawędzi.
- **Pary (MLAG/HA) i xN** jako prymitywy — mniej node'ów, czytelniej, bliżej stylu Arista.
- Najczęstszy brak merytoryczny u wszystkich: ryzyka bez mitigacji, end-to-end flow rozbity na 2 karty, brak sizing w diagramie — to rzeczy do wymuszenia w PLAN/checkliście promptu, nie w silniku.

## 4. Rekomendowana architektura dla produktu

```
prompt ──► Gemini (1 call, streamText, thinking stałe, cached system prompt ≥4k tok)
            system = reguły + gramatyka DSL + katalog Arista (tabela) + 1–2 gold examples (podobne archetypy)
            output = PLAN (wymagania R1..Rn, tiery, budżet) + DSL Tier Rails (+ area map dla site'ów)
        ──► parser tolerancyjny (naprawia, raportuje, nie rzuca) + fuzzy match SKU do bazy urządzeń
        ──► silnik: site grid → tier rows wyrównane globalnie → kolejność od LLM → centrowanie rodziców
                    → mesh collapse → routing (prosto, potem przez korytarze) → flow overlay → panel boczny
        ──► React Flow JSON (Twój format)  [streaming: renderuj site po site w miarę przychodzenia linii]
        ──► (opcjonalnie) 1 patch-call tylko przy twardych błędach z lintu, bez prawa usuwania treści
edycja ──► DSL bieżącego diagramu + polecenie → operacje add/update/remove → re-layout tylko zmienionych site'ów,
           przesunięcia użytkownika zapisane jako offset względem wyliczonej pozycji
```

Najlepsza hybryda do zbudowania: **Tier Rails wewnątrz site'u + Area Map do rozmieszczenia site'ów/paneli** (Area Map wygrał kompaktowością P2, Tier Rails wyrównaniem tierów i stylem).
Port interface mapping: ELK-owe porty/strony (FIXED_SIDE/ORDER) dopiero w widoku „physical port-level” per urządzenie, nie w widoku architektury.

## 5. Zastrzeżenia (uczciwie)

- Sonnet ≠ Gemini. Kolejny krok: ten sam harness z Gemini (wystarczy `generateText({ model: google('gemini-…'), system: runs/<concept>/system.md, prompt })` i `scripts/compile.ts`).
- n = 1–2 na wariant, 2 prompty, sędziowie to LLM. Kierunek jest wyraźny, liczby nie są statystycznie twarde.
- Każdy silnik pisany ~1 h przez agenta — jakość implementacji miesza się z jakością koncepcji (np. ELK z lepszym strojeniem i routingiem między grupami wypadłby lepiej, ale research mówi to samo: auto-layout bez tierów = spaghetti).

## 6. Pliki

- Research: `01`–`05`; koncepcje: `10`–`12`; ten raport: `20`.
- Kod koncepcji: `app/src/concepts/{baseline,tier-rails,area-map,elk-semantic,stage-directions}/` (każda: `PROMPT.md`, `index.ts`, `README.md`).
- Harness: `app/HARNESS.md`, `app/scripts/{compile,shot,metrics,orch-cli,render-prompt}.ts`.
- Wyniki: `runs/metrics.md`, `runs/judge/summary.md` (+ JSON sędziów, `key.json` = odkodowanie), `screens/*.png`.
