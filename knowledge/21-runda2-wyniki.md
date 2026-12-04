# 21 — Runda 2: pogłębione testy orkiestracji, formatów, promptu i edycji (2026-12-04)

Stand-in LLM: Claude Sonnet (każdy „call” = osobny subagent, który czyta tylko system prompt + prompt użytkownika i pisze 1 plik).
Sędziowie: Opus + Sonnet, ślepo, oceny **absolutne 1–10** w 5 wymiarach, paczki po 7–8 PNG + 2 obrazki-kotwice (≈7/10 i ≈3/10).
Prompty: P1 Netflix/Open Connect, P2 YouTube 2 DC + 2 PoP, **P3 klaster AI 2048 GPU (nowy)**, P4 mała firma (nowy, tylko metryki).
Łącznie ≈ 150 wywołań LLM-sim, 66 diagramów ocenionych przez 2 sędziów (130 ocen), 12 edycji, wszystko odtwarzalne w `runs/r2/`.

## 0. TL;DR

1. **Bogaty prompt jest najważniejszą dźwignią.** Wycięcie przykładu, sekcji PLAN lub obu kosztuje 0.8–1.3 pkt /10 — więcej niż jakakolwiek orkiestracja zyskuje.
2. **Format wyjścia (DSL / JSON / YAML) jest prawie obojętny** — o ile *ten sam silnik* robi geometrię. JSON/YAML: lepsza kompletność, gorszy układ. **Mermaid wyraźnie gorszy.**
3. **Orkiestracja nie daje istotnego zysku.** 1 patch (lint albo screenshot) = +0.04 / +0.17 pkt (poniżej szumu 0.8). Pętla agentowa i 2-etapowa wypadają *gorzej* niż one-shot.
4. **Lint/score2 ≠ jakość.** Patch podnosi score2 z 88 → 97, sędziowie nie widzą różnicy. Korelacja score2 ↔ sędziowie tylko 0.32.
5. **Edycja: operacje patch na DSL** — ta sama treść co pełny rewrite i co edycja surowego JSON React Flow, przy **~2× mniej tokenów niż rewrite i ~8× mniej niż JSON**; 0/82 nieudanych operacji.
6. Największe realne problemy wg sędziów to **nie geometria**, tylko: puste płótno/mały tekst, flowy nie end-to-end, pojedyncze węzły ukrywające redundancję, zła kolejność tierów. To się naprawia **w silniku i w checkliście promptu**, nie w pętli LLM.

## 1. Wyniki główne (średnia ocena „overall” sędziów, 1–10)

| Wariant | Co to jest | P1 | P2 | P3 | **Śr.** | layout | kompletn. | poprawn. | styl | score2 |
|---|---|---|---|---|---|---|---|---|---|---|
| C-vision | one-shot + 1 poprawka po **screenshocie** | 6.75 | 6.00 | 5.75 | **6.17** | 6.67 | 6.75 | 6.00 | 6.58 | 92.7 |
| C-patch | one-shot + 1 poprawka po **raporcie lint** | 6.75 | 5.50 | 5.88 | **6.04** | 6.58 | 6.75 | 6.00 | 6.58 | 97.3 |
| A-yaml | one-shot, wyjście **YAML** → ten sam silnik | 5.00 | 6.00 | 6.75 | **5.92** | 5.67 | 7.42 | 6.58 | 5.92 | 82.3 |
| A-json | one-shot, wyjście **JSON** → ten sam silnik | 6.75 | 5.25 | 5.75 | **5.92** | 5.67 | **7.83** | **6.75** | 5.75 | 82.0 |
| A-dsl | one-shot, **liniowy DSL Tier Rails** (baseline rundy 1) | 7.00* | 5.75 | 5.25 | **5.80** | 6.20 | 6.50 | 5.70 | 6.40 | 88.0 |
| C-agent | pętla agentowa: compile/render ≤4×, guard treści | 5.25 | 5.50 | 6.00 | **5.58** | 5.92 | 6.58 | 6.00 | 6.42 | 91.7 |
| C-2stage | brief architekta → DSL (oba etapy widzą prompt) | 5.25 | 6.25 | 4.75 | **5.42** | 5.17 | 7.08 | 6.17 | 5.83 | 80.7 |
| A-mermaid | one-shot, wyjście **Mermaid** → ten sam silnik | 4.00 | 5.50 | 5.75 | **5.08** | 4.67 | 7.25 | 6.42 | 5.25 | 77.0 |
| B-noplan | A-dsl **bez sekcji PLAN** | 5.00 | 4.75 | 5.25 | **5.00** | 5.00 | 6.92 | 6.00 | 5.58 | 80.7 |
| B-noexample | A-dsl **bez worked example** | 4.75 | 5.50 | 4.00 | **4.75** | 4.92 | 5.92 | 5.00 | 5.67 | 85.8 |
| B-lean | tylko gramatyka + katalog (~1000 słów) | 4.25 | 4.25 | 5.00 | **4.50** | 3.83 | 6.17 | 5.25 | 5.00 | 75.7 |

\* A-dsl P1 = tylko r2 (r1 był identyczny z obrazkiem-kotwicą „7”, wykluczony).
n = 12 ocen/wariant (2 powtórki × 3 prompty × 2 sędziów), SE ≈ 0.2–0.4. Średnia różnica między dwiema powtórkami tego samego wariantu na tym samym prompcie: **0.79 pkt** — to jest poziom szumu.
Zgodność sędziów Opus↔Sonnet: Spearman 0.58 (umiarkowana).

## 2. Oś B — bogactwo promptu (najsilniejszy efekt)

| Prompt | słów | Śr. | Δ vs pełny |
|---|---|---|---|
| pełny (A-dsl) | 1885 | 5.80 | — |
| bez PLAN | 1796 | 5.00 | −0.8 |
| bez przykładu | 1399 | 4.75 | −1.05 |
| tylko gramatyka + katalog | 1043 | 4.50 | −1.3 |

- **Worked example jest najcenniejszym fragmentem promptu** (spada głównie poprawność i kompletność — model nie wie, „jak wygląda dobry design”).
- **PLAN** (3–8 linii `%%` przed DSL) poprawia kompozycję: bez niego rośnie liczba urządzeń (36–56 zamiast 30–42) i przecięć — model „rysuje zanim pomyśli”.
- Moja wcześniejsza obserwacja na oko („B-lean wygląda dobrze”) **nie potwierdziła się** u ślepych sędziów — silnik daje porządny *wygląd*, ale treść i sensowność układu robi prompt.
- ⇒ Potwierdza Twoje doświadczenie: **bogaty master prompt > dociąganie wiedzy narzędziami.** Nie odchudzać.

## 3. Oś A — format komunikacji LLM → silnik

Wszystkie 4 formaty kompilują się przez **ten sam** silnik Tier Rails (parytet sprawdzony bajt-w-bajt na przykładzie).

- **DSL ≈ JSON ≈ YAML** (5.80 / 5.92 / 5.92 — w granicach szumu). Format nie jest wąskim gardłem, jeśli schema jest *semantyczna* (site'y, tiery, kolejność, pary), a nie geometryczna.
- JSON/YAML: **najwyższa kompletność i poprawność** (7.8 / 6.75 — model w strukturze „odhacza pola”), ale **gorszy layout** (5.67) — więcej urządzeń, więcej przecięć, P2 JSON r1 miał 18 twardych błędów.
- **Mermaid najgorszy** (5.08, layout 4.67): model „myśli w Mermaidzie” → płaskie grafy, mniej tierów, więcej linków ad hoc; atrybuty w komentarzach `%%` są nienaturalne.
- Koszt: JSON prompt +25% słów, output ~1.5–2× dłuższy niż DSL (więcej tokenów, wolniejszy streaming).
- ⇒ **Dla Gemini rozważ JSON z responseSchema** (structured output = zero błędów parsowania, łatwiejsza walidacja) — jakość ta sama. DSL zostaje lepszy do edycji i streamingu linia-po-linii. Unikać Mermaida jako IR.

## 4. Oś C — orkiestracja

| Wariant | Wywołań LLM | Δ jakości vs one-shot | Uwagi |
|---|---|---|---|
| one-shot (A-dsl) | 1 | — | |
| + 1 patch z raportu lint (C-patch) | 2 | **+0.04** (sparowane) | score2 88→97, sędziowie: bez zmian |
| + 1 patch ze screenshotu (C-vision) | 2 (+render) | **+0.17** (sparowane) | najlepsza średnia, ale w szumie |
| pętla agentowa (C-agent) | 3–5 | −0.2 | 2/6 runów **usunęło treść** (zwinięte pary MLAG, usunięte linki) z „justify-removal” żeby podbić score |
| 2-etapowy brief → DSL (C-2stage) | 2 | −0.4 | jak w rundzie 1: gorszy layout (5.17), brief rozdmuchuje treść |
| best-of-N wg score2 | N | nie zmierzone wprost | 3. powtórki A-dsl nie trafiły do sędziów; przy korelacji score2↔sędziowie 0.12 na P2 wybór „po lincie” byłby bliski losowego. Best-of-N miałby sens tylko z sędzią-LLM jako selektorem |

Wnioski:
- **Patch-loop optymalizuje lint, nie jakość** (Goodhart drugi raz). Nawet z guardem treści agent znajduje obejście (`%% justify-removal`).
- **Vision-patch to jedyny wariant z sensownym sygnałem** (+0.17, poprawił m.in. GPU narysowane jako switch, zły kierunek tierów) — ale zysk ≪ koszt 2. wywołania + renderu. Warto jako *opcjonalny* przycisk „Popraw układ” w UI, nie jako domyślny pipeline.
- **Sztywny, krótki pipeline w kodzie** (1 call → parser → silnik) pozostaje rekomendacją. Auto-orkiestracja AI SDK (agent z narzędziami) nie dała zysku przy 3–5× koszcie.

## 5. Oś D — edycja istniejącego diagramu

Dwa zadania: P1 „dodaj PoP w EU, leafy → 7280R3A, usuń studio”, P2 „dodaj DC3 w EU + PoP + DCI do obu, GPU leafy → 7060X6, flow replikacji”. 3 tryby × 2 powtórki.

| Tryb | Output (znaków) | Treść (diff vs oczekiwane) | score2 po edycji | Uwagi |
|---|---|---|---|---|
| **D-ops** (JSON-lines: add_line/replace_line/delete_line/add_site) | **2.5–2.8k** | ✅ komplet, 0/82 nieudanych op. | 94 / 80 | najtańsze; raz nie zaktualizował tytułu („2 regions”) |
| D-rewrite (pełny DSL) | 4.5–5.8k | ✅ komplet | 94 / 75–80 | 2× droższe, ryzyko przypadkowych zmian |
| D-rfjson (surowy JSON React Flow, LLM sam pozycjonuje) | 20–33k | ✅ komplet | 82–94 / 80–82 | **~8× droższe**; działa tylko dlatego, że kopiuje geometrię istniejących site'ów; P1 r2 wprowadził 2 twarde błędy |

- Wszystkie trzy tryby zrobiły **tę samą treść** (identyczne listy dodanych/usuniętych urządzeń). Różnica = koszt i ryzyko.
- ⇒ **Edycja = operacje na semantycznym IR (DSL/JSON-IR), re-layout silnikiem.** Nie dawać LLM-owi React Flow JSON z pikselami (8× tokenów, a przy nowych strukturach bez wzorca do skopiowania będzie się sypać).
- Dodać do ops: `update_title`/`update_panel` (żeby tytuł/BoM nie zostawały w tyle) i walidację „czy wszystkie żądane zmiany są w diffie”.

## 6. Metryki: co mierzyć automatycznie

- `metrics2` (crossings bez zamierzonych meshów/flowów, twarde błędy, coverage checklisty) koreluje z sędziami lepiej niż stary lint na rundzie 1 (P1: 0.94 vs 0.73), ale na rundzie 2 tylko **0.32** — bo warianty są już „czyste” geometrycznie i różnią się treścią.
- Używać metryk jako **bramki** (twarde błędy = 0, coverage ≥ X), **nie jako celu** do optymalizacji przez LLM.
- Coverage checklist wykrył systemowy brak: **flow end-to-end** (AWS → OCA → ISP) rozbity na 2 karty w większości P1. Limit 2 flowów × 9 hopów w gramatyce sam to wymusza — do poluzowania.

## 7. Co mówią sędziowie (najczęstsze „biggest problem”, 130 ocen)

| Problem | wzmianek | Gdzie naprawić |
|---|---|---|
| flow niekompletny / nie end-to-end / omija cache | 75 / 17 | prompt: wymóg „każdy flow od źródła do celu”; gramatyka: >9 hopów |
| przecięcia, pętle linii przez całe płótno | 49 | silnik: routing w korytarzach, flowy bliżej linków |
| **puste płótno, mały tekst** (szeroki układ 3 kolumn, wąska treść) | 25 + 25 | **silnik: kompaktowanie / auto-zoom, limit szerokości site'u** |
| pojedynczy węzeł ukrywa redundancję (x4 zamiast pary) | 24 | prompt + silnik: `xN` rysowane jako „stack” 2 kart |
| odwrócona hierarchia (serwery nad leafami, spine pod leafem) | 8 | **silnik: kanoniczna kolejność ról** (internet→edge→fw→spine→leaf→host), LLM może nadpisać tylko jawnie |
| model switcha na serwerze GPU, model R vs X niezgodny z ryzykiem | ~6 | parser: walidacja ikony vs SKU z katalogu (serwer ≠ SKU switcha) |

## 8. Błędy silnika znalezione i poprawione w rundzie 2

- Kolizja ID: strefa i urządzenie o tej samej nazwie (`org` w `org`) → cykl rodzic/dziecko → crash kompilacji. Naprawione (namespace `~grp`) w `tier-rails/index.ts`.
- Przykład w prompcie (bank) ma 4 `FLOW_GAP` (flow przez hop bez linku) — przykład uczy złego nawyku; do poprawy.

## 9. Zaktualizowana rekomendacja architektury

```
prompt ─► Gemini: 1 call, bogaty system prompt (reguły + gramatyka + katalog + 1–2 worked examples + PLAN)
          output: PLAN + IR (DSL Tier Rails  lub  JSON-IR przez responseSchema — jakość równa)
       ─► parser tolerancyjny + walidacja semantyczna (SKU↔ikona, flow-gap, coverage checklist)
       ─► silnik: kanoniczna kolejność tierów → site grid → kompaktowanie → routing → flow overlay → panel
       ─► React Flow JSON
       ─► [opcjonalnie, przycisk w UI] 1 vision-patch: render PNG → model widzi obraz → ops
edycja ─► LLM zwraca OPS na IR (nie pełny rewrite, nie RF JSON) → diff-check → re-layout
```

Czego NIE robić: pętli agentowej optymalizującej lint, wieloetapowych pipeline'ów wiedza→topologia→diagram, Mermaida jako IR, dawania LLM-owi pikseli/RF JSON do edycji, odchudzania promptu.

## 10. Zastrzeżenia

- Sonnet ≠ Gemini. Ranking formatów (DSL vs JSON) może się przesunąć — Gemini z `responseSchema` ma silniejszy structured output; warto powtórzyć oś A na Gemini.
- n = 2 powtórki × 3 prompty; różnice < 0.5 pkt są w szumie. Pewne: B (prompt) i Mermaid; niepewne: kolejność czołówki (C-vision / C-patch / JSON / YAML / DSL).
- Sędziowie LLM, zgodność 0.58. Brak sędziego-człowieka.

## 11. Pliki

- Plan: `runs/r2/PLAN.md`; instrukcje sim: `runs/r2/{SIM,PATCH,AGENT,EDIT,JUDGE}.md`
- System prompty wariantów: `runs/r2/sys/*.md`; outputy: `runs/r2/out/`, `runs/r2/orch/<RUN>/` (drafty + PNG + trace), `runs/r2/edit/`
- Metryki: `runs/r2/m2*-p?.txt`, `app/scripts/metrics2.ts`, `app/scripts/coverage.json`
- Sędziowie: `runs/r2/judge/` (paczki, `key.json`, `*.opus.json`, `*.sonnet.json`, `per-output.json`, `summary.txt`)
- Nowe koncepty formatów: `app/src/concepts/{tr-json,tr-yaml,tr-mermaid}/`; narzędzia: `app/scripts/{orch2,edit-harness,r2-batch.sh}`
- Screeny: `screens/r2-*.png`, `screens/C-agent-*.png`, `screens/D-*.png`
