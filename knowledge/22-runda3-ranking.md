# 22 — Runda 3: nowe podejścia agentowe, poprawki flowów, Area Map + RANKING (2026-12-04)

Stand-in LLM: Claude Sonnet (zamiast Gemini). Sędziowie: Opus + Sonnet, ślepo, skala 1–10 z kotwicami ≈7 i ≈3 (te same co w r2).
Prompty testowe P1 (Netflix/Open Connect), P2 (YouTube 2 DC + 2 PoP), P3 (klaster AI 2048 GPU). Zwykle 2 powtórki na wariant.
Wszystkie wyniki r3 wyrenderowane **tym samym, poprawionym silnikiem** (flow v3 + fix meshu). Surowe dane: `runs/r3/judge/` (`summary.txt`, `agg.json`, `key.json`).

## TL;DR

1. **Największy pewny zysk w tej rundzie dał silnik, a nie LLM.** Te same odpowiedzi z r2 wyrenderowane nowym silnikiem
   (flowy po grafie linków, pasy, fix meshu przez boksy) dostały w parach **+0.45** (4 wygrane, 1 remis, 0 przegranych).
2. **Najlepszy wariant: T-ops, czyli agent budujący diagram operacjami z checklistą wymagań. Średnia 6.46, o ok. 1 pkt więcej niż one-shot.**
   - Ten sam agent bez informacji o pokryciu checklisty (T-nocov) dostał 5.69. W tej samej paczce różnica wynosi ok. 0.8.
   - Zysk daje więc głównie **pętla „checklista wymagań → co jeszcze brakuje”**, a sam tryb budowania operacjami daje niewiele (+0.25 vs one-shot, w granicach szumu).
   - **Uwaga:** checklista (`app/scripts/coverage.json`) jest tą samą listą, z której liczymy pokrycie, więc to częściowo przeciek wyroczni.
   - W produkcie checklistę musiałby wyciągać LLM z promptu. Tego jeszcze nie zmierzyliśmy i to jest następny test.
3. **Nie pomogły:**
   - krytyk merytoryczny + patch (−0.08 w parach: kompletność ↑, layout ↓);
   - best-of-3 z selektorem patrzącym na obrazy (5.25 vs średnia 5.44; selektor 3/3 razy wybrał pozycję „A”, co wygląda na bias pozycji; wyrocznia pokazuje, że do zdobycia było +0.5);
   - prompt v3 (4 flowy, reguła end-to-end): 5.44 vs 5.90 dla starego promptu na nowym silniku (więcej flowów oznacza ciaśniejszy layout).
4. **Area Map przegrywa: 4.54, layout 4.0.** Ładny jako kompozycja strony (dev2), ale na prawdziwych promptach ciasno, z drobnym tekstem i długimi kablami.
   Do architektury produktu zostaje tylko pomysł mapy obszarów do rozmieszczania site'ów i paneli. Silnik wewnątrz site'u to Tier Rails.
5. **Dynamiczny przykład dobrany do archetypu (R-few): 5.71, czyli +0.27 vs A-dsl3, w granicach szumu.** Wynik zależy od trafności doboru:
   - pomógł na P2/P3;
   - zaszkodził na P1, gdzie wybrany był przykład `sp-edge`.
6. **Planner + równoległe site'y (PAR) są kruche.** Wszystkie 3 wyniki zepsuły się na styku (podwójny nagłówek `site`, klony `like=` puste) i dostały 3.33.
   Po poprawce merge'a w kodzie: 5.67, ale te wyniki oceniano osobno, więc są mniej wiarygodne. Ryzyko integracji rośnie z liczbą wywołań.

## RANKING (wszystkie warianty, skala r3; warianty z r2 przeliczone offsetem −0.35 z 5 wspólnych elementów)

| # | Wariant | Śr. overall | Runda | Co to jest | Uwagi |
|---|---|---|---|---|---|
| 1 | **T-ops** | **6.46** | r3 | agent AI SDK-style: buduje diagram partiami operacji (`orch3 ops`), widzi status kompilacji + **pokrycie checklisty wymagań** + 1 render | kompletność 7.92; checklista = częściowy przeciek wyroczni |
| — | N-oracle | 5.92 | r3 | najlepsza z 3 powtórek A-dsl3 wg sędziów (górna granica best-of-3) | nie jest osiągalny bez dobrego selektora |
| 2 | **ENG** | 5.90 | r3 | stare odpowiedzi A-dsl (r2) + **nowy silnik** | czysty efekt silnika +0.45 |
| 3 | C-vision | 5.82* | r2 | one-shot + 1 patch po screenshocie | *stary silnik, zapewne ~+0.4 na nowym |
| 4 | R-few | 5.71 | r3 | one-shot + przykład dobrany słowami kluczowymi z biblioteki 5 archetypów | zależny od trafności doboru |
| 5 | C-patch | 5.69* | r2 | one-shot + 1 patch po raporcie lint | *stary silnik |
| 5 | T-nocov | 5.69 | r3 | jak T-ops, ale bez checklisty | skalibrowane (+0.36) z elementów referencyjnych |
| 7 | PAR | 5.67 | r3 | planner + równoległe autorstwo site'ów + merge w kodzie | oceniane osobno; zepsute przed fixem merge'a (3.33) |
| 8 | A-yaml / A-json | 5.57* | r2 | one-shot, IR w YAML / JSON | *stary silnik |
| 10 | A-dsl | 5.45* | r2 | one-shot DSL (prompt r2) na starym silniku | baseline |
| 11 | A-dsl3 | 5.44 | r3 | one-shot DSL, prompt v3 (4 flowy, end-to-end) | gorszy niż stary prompt na nowym silniku (5.90) |
| 12 | C-critic | 5.38 | r3 | one-shot → krytyk-architekt (tekst) → patch | kompletność ↑, layout ↓ |
| 13 | N-select | 5.25 | r3 | 3 próbki → selektor multimodalny wybiera | bias pozycji, brak zysku |
| 14 | C-agent | 5.23* | r2 | pętla agentowa z lintem (≤4 kompilacje) | wycinał treść |
| 15 | C-2stage | 5.07* | r2 | brief → DSL | gubi szczegóły |
| 16 | A-mermaid | 4.73* | r2 | IR w Mermaid | |
| 17 | B-noplan | 4.65* | r2 | prompt bez sekcji PLAN | |
| 18 | AM (Area Map) | 4.54 | r3 | inny silnik: mapa obszarów (grid-template-areas) | layout 4.0 |
| 19 | B-noexample | 4.40* | r2 | prompt bez przykładu | |
| 20 | B-lean | 4.15* | r2 | tylko gramatyka + katalog | |
| — | A-think | — | r3 | prompt z 20–45 liniami myślenia | **nie uruchomione**: filtr bezpieczeństwa zatrzymał subagenta (fałszywy alarm), nie obchodziłem blokady |

Szum: dwie powtórki tego samego wariantu różnią się średnio o 0.61. Zgodność sędziów Opus–Sonnet (Spearman) to 0.43, nisko.
Różnice < ~0.5 traktuj jak remis. Pewne są: efekt silnika (paired), przewaga T-ops nad resztą (~1 pkt), słabość Area Map / Mermaid / odchudzonych promptów.

Ranking z rundy 1 (inne skale, tylko miejsca): Tier Rails > Area Map ≈ (na P2) > Stage Directions > Baseline > ELK Semantic.

## Odpowiedzi na „każdy aspekt agentowości”

| Aspekt | Testowane | Wniosek |
|---|---|---|
| **Generacja** | one-shot · budowanie operacjami (T-ops/T-nocov) · dekompozycja równoległa (PAR) · 2-stage (r2) | Budowanie operacjami ≥ one-shot (+0.25, szum). PAR kruchy. 2-stage gorszy. |
| **Feedback** | lint (r2) · screenshot (r2) · krytyk merytoryczny (r3) · **checklista wymagań z pokryciem (r3)** | Jedyny feedback o dużym efekcie: **„których wymagań jeszcze brakuje”**. Lint i krytyk nie dają zysku albo psują layout. |
| **Selekcja** | best-of-3 + selektor multimodalny | Potencjał +0.5 (wyrocznia), ale selektor LLM go nie łapie (bias pozycji). Nie warto bez lepszego selektora. |
| **Kontekst / wiedza** | statyczny przykład · dynamiczny przykład wg archetypu (R-few) · bez przykładu (r2) | Przykład w prompcie jest kluczowy (r2: −1.05 bez niego). Dobór do archetypu daje małą przewagę, gdy trafiony. |
| **Myślenie** | A-think | nie zmierzone (blokada) |
| **Silnik vs LLM** | ten sam output, stary vs nowy silnik | **+0.45 pewne**. Inwestycja w silnik daje więcej niż każda orkiestracja poza checklistą. |
| **Reprezentacja** | Tier Rails vs Area Map | Tier Rails wyraźnie (5.4–5.9 vs 4.5). |

## Co się zmieniło w silniku (runda 3)

- **Flowy v3** (tier-rails + area-map):
  - przerwa między hopami jest trasowana najkrótszą ścieżką po grafie linków (mesh, pary, kontenery), na karcie jako „via X”;
  - FLOW_GAP 27 → 4;
  - pasy per flow (prawa strona kierunku), brak pętli i cofania;
  - jedna strzałka i jeden badge na krok, badge omijają boksy;
  - strzałki w kolorze flowu;
  - limit 4 flowy / 14 hopów;
  - flow wewnątrz site'u nie wychodzi poza site.
- **Mesh przez boksy:** jeśli którykolwiek link fanu przecinałby boks, cały mesh rysuje się jako szyna. Twarde błędy 37 → 1. Agent nie musi już zamieniać par MLAG na xN, żeby podbić lint (co robił w T-ops-p2-r2).
- **Fix kolizji ID** obszar/urządzenie w Area Map (`~grp`, tak jak wcześniej w Tier Rails).

## Rekomendacja (zaktualizowana)

```
prompt ─► [LLM] ekstrakcja checklisty R1..Rn z promptu (lub w PLAN tej samej odpowiedzi)
       ─► [LLM] generacja IR (DSL/JSON) — 1 wywołanie, bogaty prompt + przykład dobrany do archetypu
       ─► silnik (deterministyczny) + automatyczne sprawdzenie pokrycia checklisty w kodzie
       ─► jeśli brakuje Rn: 1–2 rundy operacji „dodaj brakujące” (ops na IR, bez prawa usuwania)
       ─► render
```

- Agentowość, która działa: **narzędzie do edycji IR operacjami + sprawdzanie pokrycia wymagań**, maks. 2–3 rundy, zakaz usuwania treści.
- Nie warto: selektor best-of-N, krytyk tekstowy, wieloetapowe/równoległe pipeline'y, Area Map jako silnik główny.
- Najwięcej jakości kupuje silnik. Następne kroki w silniku:
  - kanoniczna kolejność tierów (sędziowie: GPU nad switchami, spine pod leafami);
  - liczności `x10M` / `x5k` (agenci dostali błąd parsera i wpisali 10000 zamiast 10M);
  - mniej pustego miejsca i czcionka zależna od skali (P2: „tekst za mały” to najczęstszy zarzut);
  - pojedyncze DX/edge jako SPOF (lint ostrzegawczy).

## Następne testy

1. **Checklista wyciągana przez LLM** zamiast `coverage.json` (rozstrzyga, czy wynik T-ops przenosi się do produktu).
2. Powtórzyć T-ops / ENG / A-json na Gemini z `responseSchema`.
3. Przerenderować warianty r2 nowym silnikiem i ocenić je razem z r3 (wyrównanie rankingu bez offsetu).
4. Lepszy selektor (pairwise, losowe kolejności ×2) albo odrzucenie best-of-N.

## Pliki

- **Instrukcje wywołań:** `runs/r3/CRITIC.md`, `SELECT.md`, `PAR-PLAN.md`, `PAR-SITE.md`, `OPSAGENT.md`, `OPSAGENT-nocov.md`, `ops-build.md`.
- **Prompty:** `runs/r3/sys/` (A-dsl3, A-think, AM, AM3, R-few-p*).
- **Biblioteka przykładów:** `runs/r3/examples/` + `retrieve.py`.
- **Wyniki:**
  - `runs/r3/out/*.txt` (+ `ctl/ENG-*`), `runs/r3/orch/T-*/` (ślady agentów), `runs/r3/critic/`, `runs/r3/select/`, `runs/r3/par/`;
  - screeny `screens/r3-*.png`, w viewerze lista `r3-*`.
- **Kod:**
  - `app/scripts/orch3.ts` (agent ops, `NOCOV=1`), `app/scripts/flowcheck.ts`, `app/scripts/r3-batch.sh`;
  - silniki `app/src/concepts/{tier-rails,area-map}/`.
- **Ocena:** `runs/r3/build-judge.py`, `runs/r3/agg.py`, `runs/r3/judge/summary.txt`.

## Dopisek — runda 4: LLM jako silnik geometrii (szczegóły: `23-llm-jako-silnik.md`)

Ta sama treść (A-dsl3), różna geometria; skala r4 (nieporównywalna bezpośrednio z r3):

| Wariant | Overall r4 | vs pełny kod (pary) |
|---|---|---|
| HYB: kod + 1 LLM-vision poprawka rozmieszczenia | 5.42 | +0.50 (4/6) |
| L3: 3 wywołania LLM (makro → wnętrza → vision fix) | 5.25 | +0.33 |
| CODE: pełny silnik (rozmieszczenie + routing) | 4.92 | — |
| L1: 1 wywołanie LLM | 4.67 | −0.25 |
| NOROUTE: kod bez routingu | 4.00 | −0.92 |

Wniosek: LLM nadaje się do **rozmieszczenia** (zwłaszcza z pętlą vision), a **routing** krawędzi powinien zostać w kodzie.

## Dopisek — runda 5: feedback dla LLM-korektora bez screenshota (szczegóły: `24-feedback-bez-screenshota.md`)

Kod układa → LLM zwraca deltę pozycji → **kod routuje**. Skala r5:

| Feedback dla LLM | Overall | vs sam kod (pary) | koszt wejścia |
|---|---|---|---|
| **tekst + mapa ASCII** | **6.00** | **+0.83 (0 przegranych)** | ~950 tok., 3.8 KB, stały |
| pełny PNG | 5.67 | +0.50 | ~1k tok., 0.5–10 MB |
| miniatura + 2 wycinki | 5.58 | +0.42 | ~2.7k tok. |
| schemat | 5.50 | +0.33 | ~0.7k tok. |
| sam kod | 5.17 | — | 0 |

Wniosek: screenshot niepotrzebny. Tekstowy raport geometrii daje co najmniej tyle samo przy stałym, małym koszcie.
