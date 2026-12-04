# 23 — Czy osobne wywołania LLM mogą być „silnikiem”? (runda 4, 2026-12-04)

Pytanie: zamiast deterministycznego kodu (layout + routing) niech geometrię liczą osobne wywołania LLM.

## Projekt eksperymentu

Wejście było stałe: 6 odpowiedzi semantycznych A-dsl3 (P1–P3 × r1, r2). Zmieniała się tylko geometria. Wygląd węzłów, kolory, panele i treść są identyczne.

| Wariant | Rozmieszczenie | Krawędzie | Wywołania LLM |
|---|---|---|---|
| CODE | silnik Tier Rails | routing silnika (ortogonalny, szyny meshu, pasy flowów) | 0 |
| NOROUTE | silnik Tier Rails | proste (routing wyłączony) | 0 |
| L1 | 1 wywołanie LLM: lista elementów z wymiarami + linki → pozycje i rozmiary wszystkiego | proste (LLM mógł dać punkty) | 1 |
| L3 | 3 wywołania: makro (site'y, panele) → wnętrza site'ów → poprawka po obejrzeniu renderu (vision) | proste | 3 |
| HYB | silnik Tier Rails, potem LLM ogląda render i przesuwa elementy | proste | 1 |

LLM-silnik: Sonnet. Sędziowie: Opus + Sonnet, ślepo, kotwice jak w r2/r3. 30 diagramów.
Harness: `app/scripts/llm-engine.ts` (`export` / `apply` / `check`), instrukcje `runs/r4/*.md`, wyniki `runs/r4/`.

## Wyniki: sędziowie

| Wariant | Overall | P1 | P2 | P3 | Layout | Style |
|---|---|---|---|---|---|---|
| **HYB** (kod + LLM-poprawka) | **5.42** | 6.00 | 5.75 | 4.50 | **5.58** | **5.67** |
| **L3** (3 wywołania LLM) | 5.25 | 5.25 | 5.50 | 5.00 | 5.50 | 5.33 |
| CODE (pełny silnik) | 4.92 | 4.50 | 5.75 | 4.50 | 4.92 | 5.17 |
| L1 (1 wywołanie LLM) | 4.67 | 5.75 | 4.25 | 4.00 | 4.83 | 4.92 |
| NOROUTE (kod bez routingu) | 4.00 | 4.25 | 4.00 | 3.75 | 3.83 | 4.50 |

Porównania w parach (ta sama treść):

| Porównanie | Δ overall | W / T / L |
|---|---|---|
| NOROUTE vs CODE (wartość routingu) | **−0.92** | 0/1/5 |
| L1 vs CODE | −0.25 | 3/0/3 |
| L3 vs CODE | +0.33 | 3/1/2 |
| HYB vs CODE | **+0.50** | 4/0/2 |
| L1 vs NOROUTE (samo rozmieszczenie, linie proste w obu) | +0.67 | 4/0/2 |
| L3 vs NOROUTE | **+1.25** | **6/0/0** |
| HYB vs NOROUTE | **+1.42** | **6/0/0** |

## Wyniki: geometria (średnio na diagram)

| Wariant | nakładania | linki przez boksy | flowy przez boksy | linki przez obce site'y | przecięcia linków | wypełnienie | skala przy 1600×1000 |
|---|---|---|---|---|---|---|---|
| CODE | 0 | **0** | **0** | **0** | **12.8** | 0.65 | 0.50 |
| NOROUTE | 0.7 | 11.0 | 2.0 | 6.0 | 28.0 | 0.65 | 0.50 |
| L1 | 0.8 | 7.2 | 1.7 | 1.2 | 21.3 | 0.61 | **0.61** |
| L3 (po 2 wywołaniach) | 0.5 | 7.7 | 2.0 | 1.7 | 29.5 | 0.53 | 0.57 |
| L3 (po poprawce vision) | 0.2 | 4.3 | 0.3 | 0.3 | 24.0 | 0.51 | 0.56 |
| HYB | 0.8 | 3.7 | 0.2 | 3.3 | 23.5 | 0.63 | 0.58 |

Koszt LLM-silnika:
- **L1:** 1 wywołanie; wejście 5–16 tys. znaków (≈1.5–5 tys. tokenów), wyjście 1–3 tys. znaków.
- **L3:** 3 wywołania, ostatnie z obrazem.
- **HYB:** 1 wywołanie z obrazem.
- **Kod:** milisekundy, 0 zł.

## Wnioski

1. **Tak, LLM może być silnikiem rozmieszczenia, i to dobrym.**
   - Przy tych samych prostych krawędziach rozmieszczenie z 3 wywołań LLM wygrało z rozmieszczeniem z kodu we wszystkich 6 parach (+1.25).
   - LLM lepiej wykorzystuje płótno (większa skala tekstu, mniej linii przez obce site'y). Rozumie też, co jest ważne: zbliża powiązane elementy i układa flowy czytelnie.
2. **LLM nie zastąpi routingu krawędzi.**
   - Wyłączenie routingu kosztuje kod −0.92. Wszystkie warianty LLM mają dalej 4–7 linków przez boksy i 2× więcej przecięć niż CODE.
   - Routing (omijanie przeszkód, szyny meshu, pasy flowów) to zadanie algorytmiczne, w którym kod jest bezkonkurencyjny i darmowy.
3. **Pętla z obrazem jest kluczowa dla LLM-silnika.**
   - L1 (bez widzenia) jest słabszy od kodu.
   - L3 po poprawce vision: linki przez boksy 7.7 → 4.3, flowy przez boksy 2.0 → 0.3; w ocenie sędziów lepszy od kodu.
   - LLM „na ślepo” liczy współrzędne przeciętnie, ale dobrze poprawia to, co widzi.
4. **Najlepsza kombinacja to hybryda: kod układa, LLM poprawia po obejrzeniu, i to nawet bez routingu** (HYB 5.42 > CODE 4.92, 4/6 wygranych).
   Tu wyjaśnia się też poprzednie pytanie „czy silnik nas ogranicza”. Ogranicza: LLM z wolną ręką poprawił kompozycję, której reguły silnika nie umiały zrobić (puste przestrzenie, kolejność, proporcje).

## Ograniczenia

- n = 6 par na wariant. Szum między powtórkami ≈ 0.6, a zgodność sędziów jest niska.
  Pewne są: wartość routingu (5/6) i przewaga LLM-rozmieszczenia nad kodem bez routingu (6/6). HYB > CODE jest prawdopodobne, ale niepewne (4/6).
- NOROUTE nie jest „najlepszym kodem pod proste linie”. Silnik projektuje układ pod własny routing, więc wyłączenie routingu krzywdzi kod bardziej niż układy LLM, które od początku zakładały proste linie.
- Oceny w tej rundzie są ogólnie niższe niż w r3 (inne paczki, inny kontekst sędziów). Porównywać tylko w obrębie rundy.

## Rekomendowana architektura (aktualizacja)

```
LLM (treść, IR) ─► silnik: rozmieszczenie wstępne ─► render ─► LLM-vision: przesunięcia / kolejność / rozmiary (1 wywołanie, ops)
                                                              ─► silnik: ROUTING na nowych pozycjach (kod) ─► render końcowy
```

Następny test: **HYB + routing kodu** (silnik przyjmuje pozycje z LLM jako override i dopiero potem routuje).
Oczekiwanie: połączyć +0.5 z kompozycji LLM i +0.9 z routingu. Użytkownik i tak potrzebuje tej samej funkcji: ręczne przesunięcie węzła, a potem przeliczenie samych krawędzi.
