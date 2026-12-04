# 24 — Czy LLM-korektor układu potrzebuje screenshota? (runda 5, 2026-12-04)

Kontekst:
- Runda 4 pokazała, że hybryda „kod układa → LLM poprawia rozmieszczenie” daje +0.5. Wtedy jednak LLM dostawał pełny PNG, a krawędzie zostawały proste.
- Zastrzeżenie użytkownika: diagramy mają nawet 10000×2000 px, więc wysyłanie pełnych screenów jest nie do przyjęcia.

## Projekt

Pipeline docelowy: **kod układa → 1 wywołanie LLM zwraca DELTĘ (tylko zmienione elementy) → kod ROUTUJE krawędzie na nowych pozycjach**.
Nowe w silniku: `llm-engine.ts route <case> <delta>`. Silnik przyjmuje nadpisanie pozycji i dopiero potem routuje (linki, szyny meshu, flowy, etykiety).

4 sposoby feedbacku dla LLM. Wspólne wejście: `elements.json` + `engine-layout.json` (pozycje liczbowo).

| Tryb | Co dostaje LLM | Rozmiar (śr. 6 przypadków) | ~tokeny* | Duży diagram 12 325 px |
|---|---|---|---|---|
| png | pełny screenshot 3300×2100 | 522 KB | ~1030 | 243 KB / ~1030 |
| **text** | raport problemów (pusta przestrzeń, bboxy site'ów, linki przez boksy, skupiska przecięć, ciasne odstępy) + mapa zajętości ASCII 80×24 | **3.8 KB** | **~950** | **3.4 KB / ~860** |
| thumb | miniatura 1024 px + 2 wycinki ≤1024² w miejscach problemów | 204 KB | ~2700 | 190 KB / ~2700 |
| schema | schemat ≤1024 px: same prostokąty site'ów z ID, kropki zamiast urządzeń, linie między site'ami | 63 KB | ~690 | 54 KB / ~520 |

\*Tokeny obrazów są szacunkiem (258 tokenów za kafel 768² po skalowaniu). Tekst ≈ znaki/4.

Uwaga pomiarowa: PNG 1:1 dużego diagramu (12 405×1 544) miał tylko 630 KB, bo białe tło dobrze się kompresuje.
Problemem dużych diagramów nie są megabajty, tylko **czytelność po zmniejszeniu**: przy pełnym screenie tekst ma ok. 1.7 px.

## Wyniki: sędziowie (Opus + Sonnet, ślepo; 6 przypadków P1–P3 + 1 duży)

| Wariant | Overall (6 przyp.) | Layout | Style | vs CODE (pary) | Duży diagram overall / layout |
|---|---|---|---|---|---|
| CODE (sam silnik) | 5.17 | 5.08 | 5.33 | — | **2.0 / 1.0** |
| **text** | **6.00** | **6.08** | **6.17** | **+0.83** (3W/3T/0L) | 4.0 / 3.0 |
| png | 5.67 | 5.75 | 5.67 | +0.50 (3W/3T/0L) | 4.5 / 3.5 |
| thumb | 5.58 | 5.33 | 5.58 | +0.42 (4W/2T/0L) | 4.5 / 3.5 |
| schema | 5.50 | 5.50 | 5.67 | +0.33 (2W/4T/0L) | 4.0 / 3.0 |

Remisy biorą się z tego, że LLM w części przypadków uznał układ za dobry i zwrócił pustą deltę (png 2/6, text 2/6, schema 3/6, thumb 0/6).

## Wyniki: geometria (po routingu kodu)

- Wszystkie tryby: 0 nakładań, 0 linków i flowów przez boksy. Routing kodu sprząta wszystko, co LLM przesunął.
- Przecięcia na 6 przypadkach bez zmian (12–13). Zmienia się kompozycja: proporcje, puste miejsca, skala.
- Duży diagram:
  - CODE: 12 325×1 480 (proporcje 8.3:1), skala przy 1600×1000 = 0.13;
  - każdy tryb przełamał pasek na siatkę ~4 600×3 300 (1.4:1), skala ≈ 0.30, czyli **2.3× większy tekst**;
  - przecięcia: thumb 108 (mniej niż CODE 116), png 129, schema 136, text 149.

## Wnioski

1. **Screenshot nie jest potrzebny.** Najlepiej wypadł tryb tekstowy (+0.83, 0 przegranych). Kosztuje ~950 tokenów niezależnie od rozmiaru diagramu i ma 3.8 KB zamiast 0.5–10 MB.
   Różnice między trybami są w granicach szumu (n=6), ale żaden tryb z obrazem nie był lepszy od tekstu.
2. **Każda korekta LLM + routing kodu ≥ sam kod.** 0 przegranych na 24 pary. To potwierdza architekturę z r4: LLM odpowiada za kompozycję, kod za krawędzie.
3. **Duży diagram ratuje głównie przełamanie układu**, czyli decyzję makro (2.0 → 4.0–4.5). Wynik 4–4.5 to wciąż za mało: dużo długich linii WAN między rzędami i drobny tekst.
   - Przełamanie zbyt szerokiego układu kod może zrobić sam (reguła: proporcje > 3 → zawijaj site'y w siatkę). LLM wtedy wybiera tylko, *które* site'y trafiają do którego rzędu.
   - Przy dużych diagramach potrzebne są też widoki: przegląd (site'y jako bloki) + rozwinięcie site'u. Jeden ekran z 121 urządzeniami nie będzie czytelny.
4. **Format odpowiedzi = delta.** Skaluje się (LLM zwraca 0–37 zmian zamiast całego layoutu) i jest bezpieczny: nie da się niczego usunąć.

## Rekomendowana architektura (aktualizacja)

```
LLM: treść (IR) → kod: rozmieszczenie (+ auto-zawijanie szerokich układów)
   → kod: raport geometrii (tekst + mapa ASCII, ~1k tokenów, stały koszt)
   → LLM: delta pozycji (opcjonalnie, 1 wywołanie)
   → kod: routing krawędzi na nowych pozycjach → diagram
```

## Ograniczenia

- n = 6 par + 1 duży przypadek, jeden LLM-korektor (Sonnet zamiast Gemini).
- „Tokeny” obrazów to szacunek. Rzeczywisty koszt w Gemini zależy od `media_resolution`.
- Ocena dużego diagramu: 1 obraz na wariant, 2 sędziów, więc tylko kierunkowo.

Pliki:
- `app/scripts/llm-engine.ts` (route), `app/scripts/r5-feedback.ts` (generatory feedbacku);
- `runs/r5/FIX-*.md`, `runs/r5/fb/`, `runs/r5/delta/`, `runs/r5/check-summary.txt`, `runs/r5/judge/summary.txt`;
- screeny `screens/r5-*.png`.
