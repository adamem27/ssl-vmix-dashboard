# GeoRacing: rekorder i pobieranie archiwów

Faza 0 modułu TRACKING GFX. Dwa samodzielne skrypty Node (bez instalacji paczek, nie ruszają dashboardu ani bazy).
Wszystko, co zapisują, trafia do `data/tracking/` (folder `data/` jest w `.gitignore`).

## Token

Kolejność: `--token`, zmienna `GEORACING_TOKEN`, plik `data/georacing-token.txt`.
Token nigdy nie trafia do zapisywanych plików ani do logów (jest maskowany). Nie wpisuj go do repozytorium.

## Rekorder (w dniu wyścigu)

Najprościej: dwuklik `georacing-recorder.bat` (Windows) albo `georacing-recorder.command` (macOS) w głównym folderze.
Za pierwszym razem pyta o token i zapisuje go do `data/georacing-token.txt`. Okno zostawiamy otwarte przez cały dzień.

```
node scripts/georacing/recorder.mjs --event 102239
node scripts/georacing/recorder.mjs --event 102239 --race 103592,103594
node scripts/georacing/recorder.mjs --event 102239 --race 103592 --force   # nagrywa też poza oknem live
```

- Co minutę czyta `races`. Wyścig nagrywa od 15 min przed `available_time` do `end_time`, albo do 10 min po tym,
  jak wszystkie łódki mają czas mety. Kilka wyścigów naraz to nie problem.
- Co 1 s: `live`, `ranks`, `live&raw=1`. Co 3 s: `splittimes`. Co 60 s: `race`, `actors`, `courses`.
- Zapisuje tylko odpowiedzi, które się zmieniły, z czasem pobrania.

Wynik: `data/tracking/rec/<event>/<raceId>_<nazwa>/`

| Plik | Zawartość |
| --- | --- |
| `stream.ndjson` | jedna linia na zmienioną odpowiedź: `{"t", "data", "status", "ms", "body"}` (`body` = surowy tekst z API) |
| `static/*.json` | `race`, `actors`, `courses` (nowy plik przy każdej zmianie) |
| `polls.ndjson` | co minutę: liczba zapytań, zmian, pustych odpowiedzi, błędów, średni czas odpowiedzi |

## Archiwa zakończonych wyścigów

```
node scripts/georacing/fetch-archive.mjs --event 102236                 # wszystkie wyścigi 1/8
node scripts/georacing/fetch-archive.mjs --event 102236 --race 103588
```

Pobiera `race`, `actors`, `courses`, `splittimes`, ostatnią klatkę `live` i `ranks` oraz minutowe pliki surowego GPS
`positions/RRRR_MM_DD__GG_MM__positions` (ok. 200 KB na minutę). Pliki już pobrane pomija, więc można przerwać i wznowić.

Wynik: `data/tracking/archive/<event>/<raceId>_<nazwa>/` + `summary.json`.

## Testy bez internetu

Oba skrypty przyjmują `--base http://127.0.0.1:PORT/`, czyli adres serwera w formacie GeoRacing (mock z fazy 1).
