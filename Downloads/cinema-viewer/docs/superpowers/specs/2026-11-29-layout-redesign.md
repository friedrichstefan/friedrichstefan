# Layout Redesign — Cinema Viewer

**Datum:** 2026-11-29  
**Status:** Genehmigt

## Problem

Vier Bereiche wurden als überladen oder unübersichtlich identifiziert:
1. Zu voller Header-Bereich (Titel, Legende, Leinwand übereinander gestapelt)
2. Viewer-Footer unlesbar (6 Stats zu eng bei 500px Breite)
3. Controls zu gedrängt (Film-Select + 4 Buttons wrappen)
4. Panels wirken verschmolzen (1px Border kaum sichtbar)

## Ziel

Luftigeres Design kombiniert mit mehr Platz für Inhalt — weniger visuelle Chrome, klarere Hierarchie.

## Gewählter Ansatz: Unified Toolbar (Option A)

---

## Änderungen im Detail

### 1. Sitzplan-Header (`#seat-panel-header`)

**Vorher:** Titel + Legende nebeneinander, Leinwand-Label in eigener Zeile → ~80px Höhe.

**Nachher:**
- Eine einzige Zeile, ~52px hoch
- Links: `Kinoname` (fett) + `· Filmtitel` (gedimmt, kleinere Schrift) in einer Reihe
- Rechts: Legende mit Farbpunkten + Text-Labels, kompakter (kleinere Schrift, engere Abstände)
- Leinwand-Label bleibt, wird auf 32px Höhe reduziert und etwas transparenter

**Einsparung:** ~28px vertikale Höhe → mehr Raum für den Sitzplan.

---

### 2. Viewer-Controls (`#viewer-controls`)

**Vorher:** Film-Select + `Lichter dimmen` + `‹` + `›` + `✕` ohne Gruppierung → Wrapping bei kleiner Breite.

**Nachher:** Drei klar getrennte Gruppen in einer Zeile:
- **Gruppe 1 (links):** Film-Select (`max-width: 180px`)
- **Gruppe 2 (mitte):** `‹` / `›` Icon-Buttons (Navigation)
- **Gruppe 3 (rechts):** `Dim`-Button + `✕`-Button

Trenner zwischen Gruppen: `|` als subtiler vertikaler Divider (`1px solid var(--border)`).  
Kein Wrapping mehr bei 500px Breite.

---

### 3. Viewer-Footer (`#viewer-footer`)

**Vorher:** 6 Stats (`Reihe`, `Platz`, `Typ`, `Sicht`, `Abstand`, `FOV`) gleichbreit in einer Zeile → Werte kaum lesbar bei 13px.

**Nachher:** Zwei Zeilen:
- **Zeile 1:** `Reihe` · `Platz` · `Typ` · `Sicht` · `Abstand` als horizontale Kacheln mit mehr Padding
  - Label: 10px (bleibt), Wert: 16px (war 13px)
- **Zeile 2:** FOV-Slider in voller Breite — Label links, Slider in der Mitte, Wert rechts

---

### 4. Panel-Trennung

**Vorher:** `border-left: 1px solid var(--border)` — fast unsichtbar.

**Nachher:**
- `border-left: 2px solid var(--accent)` am `#viewer-panel`
- Hintergrund des Viewer-Panels: `#13131c` (war `#111118`) — stärkerer Kontrast zum Sitzplan-Panel (`#0a0a0f`)

---

## Betroffene Dateien

- `index.html` — `#seat-panel-header` Struktur: Titel + Film inline
- `style.css` — Alle vier Bereiche oben; keine Änderungen an `main.js`

## Nicht in Scope

- Funktionsänderungen (3D-Rendering, Sitzauswahl-Logik)
- Responsive-Breakpoint-Änderungen
- Neue Features
