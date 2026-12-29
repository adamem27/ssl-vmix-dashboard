# Vanto – dashboard danych, trackingu i grafik

Dashboard działa sam (przeglądarka) i jako część programu **Vanto** na Maca i Windows, który ma w środku także 3D. Wspólny opis modułów: niżej, **Moduły**.

Lokalna aplikacja dla operatora transmisji regat: drużyny i ich 11 slotów graficznych (PNG), baza zawodników, floty po cztery łódki oraz dzienne deklaracje załóg z synchronizacją ze strony organizatora. Dane trzymane są w SQLite i w lokalnym katalogu plików. Przygotowuje grunt pod późniejsze zasilanie grafik vMix (JSON / Google Sheets).

Interfejs jest po angielsku. Menu po lewej ma działy: **Tracking**, **On air**, **Teams & results**, **Graphics** i na dole Settings; ikoną obok nazwy eventu zwija się do samych ikon, a na telefonie wysuwa się z boku. **⌘K** (Ctrl+K) szuka strony, wyścigu albo drużyny. Przełącznik **Light / Dark / Auto** jest na dole menu (Auto = jak w systemie, wybór pamięta przeglądarka).

**Commentator** (podgląd dla komentatorów: zakładki flot, 4 składy obok siebie, po najechaniu na zawodnika popup ze zdjęciem, numerem, pozycją, kapitanem i wynikami; klawisze 1–9 przełączają floty).

Ekran startowy **Overview** to jedna tabela wszystkich drużyn: flaga, kod, nazwa, flota w wybranym zestawie, stan 11 grafik, liczba żeglarzy i deklaracja na wybrany dzień. Kliknięcie drużyny rozwija jej żeglarzy (zdjęcie, numer i pozycja z profilu, numer i pozycja z deklaracji dnia, najlepsze wyniki). Wyszukiwarka filtruje po drużynie i nazwisku, a dane odświeżają się co 30 s.

## Wymagania

- Node.js **22.12 lub nowszy** (albo 20.19+), npm. Starsze wersje (np. 22.11) nie instalują natywnego modułu narzędzia budującego (Vite/rolldown) i `npm run build` kończy się błędem „Cannot find native binding”. Sprawdź: `node -v`.
- Windows, macOS lub Linux. `better-sqlite3` ma gotowe binaria dla popularnych platform, więc zwykle nie trzeba kompilatora.

## Uruchamianie jednym kliknięciem (z automatyczną aktualizacją)

- **macOS:** kliknij dwukrotnie `start.command` w folderze projektu (za pierwszym razem: prawy przycisk → Otwórz).
- **Windows:** kliknij dwukrotnie `start.bat`.

Skrypt pobiera najnowszą wersję z GitHuba, a gdy coś się zmieniło, sam robi `npm install` i `npm run build`. Potem uruchamia dashboard i otwiera go w przeglądarce. Bez internetu startuje bieżącą wersję. Zamknięcie okna terminala zatrzymuje dashboard.

## Uruchomienie

```bash
npm install
npm run build
npm start
```

Dashboard: <http://127.0.0.1:4310>. Domyślnie serwer słucha tylko na tym komputerze.

Tryb deweloperski (przeładowanie na żywo, UI na porcie 5173, API na 4310):

```bash
npm run dev
```

Dane demonstracyjne (opcjonalnie, oznaczone „DEMO”): **Settings → Demo data → Load demo data** albo `npm run seed:demo` (`npm run seed:demo -- --remove` usuwa). Przycisk „Import test declaration page (DEMO)” przepuszcza przez importer plik `server/fixtures/demo-crew-list.html` o strukturze strony SSL, ale z fikcyjnymi drużynami DMA–DMH i nazwiskami „Demo …”.

Testy: `npm test`. Kontrola typów: `npm run typecheck`.

## Wersje aplikacji

Numer wersji to `1.0.N`: N to liczba zmian w `main`, więc rośnie o jeden z każdym pushem i wyższy numer zawsze oznacza nowszą aplikację. Numer liczy `scripts/version.mjs` przy `npm run build` (zapisuje `server/dist/version.json` razem z listą zmian z opisów commitów). Wersja jest w prawym górnym rogu dashboardu; kliknięcie pokazuje listę zmian, a kropka oznacza, że od ostatniego otwarcia doszło coś nowego. Paczka Windows ma ten sam numer w opisie wydania, a `/api/health` i `/api/version` zwracają go przez API. Przy większej zmianie podbij ręcznie `MAJOR.MINOR` w głównym `package.json` (np. na `1.1`).

## Gdzie są dane

| Co | Domyślnie | Zmienna środowiskowa |
|---|---|---|
| Katalog danych | `data/` w katalogu projektu | `DATA_DIR` |
| Baza SQLite | `data/ssl-vmix.sqlite` (+ pliki `-wal`, `-shm`) | `DB_PATH` |
| Przesłane pliki | `data/assets/Teams/<KOD> - <nazwa>/<KOD> - <slot>.png`, `data/assets/Sailors/<KOD> - <nazwa>/<NAZWISKO> <Imię> - Photo.jpg`, `data/assets/People/<osoba> - Photo.jpg` (ponowne wgranie daje nazwę z „v2”, żeby vMix odświeżył obraz; zmiana nazwy drużyny przenosi pliki) | `ASSETS_DIR` |
| Port / adres | `4310` / `127.0.0.1` | `PORT` / `HOST` |

Przesłane pliki dostają unikalne nazwy w katalogu właściciela, więc dwa pliki `flag.png` różnych drużyn nigdy się nie nadpiszą. Przy zastąpieniu grafiki stary plik tego slotu jest usuwany. Migracje bazy uruchamiają się automatycznie przy starcie.

## Kopia zapasowa i odtwarzanie

```bash
npm run backup                 # → backups/<data-czas>/ (baza + katalog assets)
npm run backup -- D:\Kopie\SSL # → D:\Kopie\SSL\<data-czas>\
```

Kopię można robić przy działającym serwerze (używane jest bezpieczne API kopii SQLite). Odtwarzanie, przy **zatrzymanym** serwerze:

```bash
npm run restore -- backups/2026-06-11-08-30-00
```

Bieżąca baza i katalog plików są przed odtworzeniem zachowywane z sufiksem `.before-restore-<data>`. Ręcznie wystarczy też skopiować plik `ssl-vmix.sqlite` i katalog `assets` przy zatrzymanym serwerze.

## Mac bez instalowania czegokolwiek

Paczka `ssl-dashboard-mac-arm64.zip` (Apple silicon, M1 i nowsze) albo `-x64.zip` (Intel) z wydania [mac-latest](https://github.com/adamem27/ssl-vmix-dashboard/releases/tag/mac-latest): rozpakuj, kliknij prawym na „SSL Dashboard.command” → Otwórz (za pierwszym razem). Ma w środku własny Node, sama się aktualizuje przy starcie (pobiera paczkę tylko, gdy jest nowsza) i otwiera przeglądarkę na zakładce Tracking. Dane są w folderze `data` obok i aktualizacje ich nie ruszają. Trackery wysyłają na adres tego Maca, port 5004. Gdy port 4310 zajmuje inny program, dashboard startuje na następnym wolnym (adres jest w oknie).

## Komputer z vMixem (Windows) bez instalowania czegokolwiek

Paczka `ssl-dashboard-windows.zip` (GitHub → Releases → "Windows package (latest)") ma w środku przenośny Node i gotową aplikację. GitHub Actions buduje ją i testuje na Windows po każdej zmianie na `main`.

1. Rozpakuj do np. `C:\SSL-Dashboard` i uruchom `SSL Dashboard.bat`.
2. Przy pierwszym starcie pyta, gdzie jest baza (aktualizacje potrzebują [klucza](#klucz-aktualizacji-repo-prywatne)):
   - adres panelu online (np. `https://sslgfx.em27code.com`) + hasło: dane edytujesz z dowolnego komputera, a ten PC tylko zapisuje lokalnie obrazy, `ssl-vmix.xlsx` i `ssl-vmix.json`,
   - Enter: panel i baza działają na tym PC (inne komputery w tej samej sieci: `http://<IP tego PC>:4310`).
3. Przy każdym starcie sprawdza i pobiera nową wersję; dane w `data\` zostają. Plik dla vMix: `C:\SSL-Dashboard\data\assets\ssl-vmix.xlsx`.
4. `Autostart ON.bat` / `Autostart OFF.bat` – start razem z Windows. Ustawienia (adres, hasło) są w `config.json`; usuń go, żeby odpowiedzieć na pytania od nowa.

## Klucz aktualizacji (repo prywatne)

Repozytorium jest prywatne, więc programy pobierają nowe wersje kluczem, który może tylko czytać to jedno repo. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token: Repository access „Only select repositories” → `ssl-vmix-dashboard`, Permissions → Contents: **Read-only**. Ten sam klucz działa wszędzie:

- **Vanto**: menu Vanto → Update key… (zapisany w postaci zaszyfrowanej).
- **SSL Dashboard na Macu**: przy starcie okno samo o niego zapyta (`update-key.txt` obok programu).
- **SSL Dashboard na Windows**: przy starcie naciśnij K i wklej (`token` w `config.json`).
- **Hosting i komputery z `git pull`**: raz `git config credential.helper store`, potem `git pull`: nazwa użytkownika to login GitHub, hasło to klucz (zapisany jawnie w `~/.git-credentials`).

Bez ważnego klucza wszystko działa dalej w obecnej wersji, tylko się nie aktualizuje. Klucz można unieważnić na GitHubie w każdej chwili.

## Dashboard online, pliki na komputerze z vMixem

Dashboard może działać na serwerze w internecie (obsługa z dowolnego komputera), a obrazy, `ssl-vmix.xlsx` i `ssl-vmix.json` i tak lądują lokalnie na komputerze z vMixem. vMix czyta tylko lokalne pliki, więc chwilowy brak internetu nie psuje grafik: zostają ostatnie dane.

**1. Serwer.** W repo jest `Dockerfile`. Działa na każdym hostingu z Dockerem i trwałym dyskiem (np. Railway, Render, Fly.io albo własny VPS):
- dysk (volume) podpięty pod `/data` – tam jest baza, obrazy i xlsx,
- zmienna `DASHBOARD_PASSWORD` – hasło do dashboardu (przeglądarka zapyta o nie raz; nazwa użytkownika dowolna),
- port `4310` (albo `PORT` ustawiony przez hosting).

Na własnym VPS: `docker build -t ssl-vmix . && docker run -d -p 4310:4310 -v ssl-data:/data -e DASHBOARD_PASSWORD=... ssl-vmix`, a przed tym HTTPS (np. Caddy).

Do trackerów i publicznego playera 2D przy dashboardzie w studiu jest gotowy zestaw w folderze `cloud`, patrz [Studio i chmura](#studio-i-chmura).

**Hosting współdzielony z DirectAdmin (np. seohost.pl), bez Dockera.** npm w tym panelu (CloudLinux) nie obsługuje workspaces, dlatego serwer używa gałęzi `deploy` z gotową, zbudowaną aplikacją (GitHub Actions odświeża ją po każdej zmianie na `main`; ręcznie: `npm run build && node scripts/build-deploy.mjs <folder>`). W panelu: Node.js App → Node 22, katalog aplikacji = folder z kodem (nie `public_html`), plik startowy `app.cjs`, zmienne `DASHBOARD_PASSWORD` i `DATA_DIR` (folder poza `public_html`). W SSH, po komendzie `source ...` z panelu: `git clone -b deploy https://github.com/adamem27/ssl-vmix-dashboard.git <folder>` (lub `git pull` przy aktualizacji; repo jest prywatne, patrz [klucz](#klucz-aktualizacji-repo-prywatne)), `npm install`, potem "Uruchom ponownie" w panelu.

**2. Komputer z vMixem (Windows).** Potrzebny Node.js i to repo. Raz uruchom `install-vmix-sync.bat`: pyta o adres dashboardu, hasło i lokalny folder (domyślnie `C:\SSL-vMix`), startuje synchronizację i dodaje ją do autostartu Windows (zminimalizowane okno "SSL vMix sync", samo się restartuje). `uninstall-vmix-sync.bat` usuwa autostart. Co 2 sekundy:
- kopiuje nowe i zmienione obrazy oraz `ssl-vmix.xlsx`, usuwa skasowane,
- zapisuje `ssl-vmix.json` (to samo co `/json/all`),
- ustawia w dashboardzie folder vMix na ten lokalny folder, więc ścieżki obrazów w xlsx/JSON wskazują pliki na komputerze z vMixem.

W prawym górnym rogu dashboardu jest znacznik "vMix PC": zielony = synchronizacja działa, czerwony = komputer z vMixem nie łączy się albo jest błąd zapisu.

W vMix: Data Sources → Excel → `C:\SSL-vMix\ssl-vmix.xlsx` (lub JSON → `C:\SSL-vMix\ssl-vmix.json`). Okno synchronizacji musi być otwarte.

## Ekran komentatora online: commentary.em27code.com

Ekran komentatora to statyczna strona w Cloudflare R2 pod naszą domeną. Na serwerze nie działa żaden program, tylko serwer WWW podaje pliki, więc nie ma czego wysypać; gdy PC na regatach jest wyłączony, strona pokazuje ostatnie dane. Co minutę (do zmiany w ustawieniach: 15 s … 5 min) dashboard buduje folder i wysyła tylko to, co się zmieniło:

- `index.html` i `assets/` – sam ekran (budowany razem z aplikacją: `web/dist/commentator.html`),
- `data.json` – wszystkie dane ekranu (wysyłany jako gzip); adresy obrazków wskazują na `img/`,
- `img/<sha1>.png|jpg` – flagi, emblematy, zdjęcia,
- `status.json` – godzina, wersja danych i co ile przychodzą; otwarta strona sprawdza go co 10 s i od razu pokazuje nowe dane (`?refresh=<s>` w adresie zmienia ten czas).

Lista wysłanych plików jest zapisana w `DATA_DIR/commentator-site/sent.json`, więc restart nie wysyła zdjęć od nowa.

**Konfiguracja (raz):**
1. Cloudflare → R2 → bucket `ssl-commentary` → Settings → Custom Domains → `commentary.em27code.com` (domena em27code.com ma DNS w Cloudflare; strona i poczta zostają na seohost).
2. R2 → Manage API tokens → token „Object Read & Write” tylko do tego bucketu.
3. Dashboard → **Settings → Commentator online**: endpoint S3 (`https://<account-id>.r2.cloudflarestorage.com`), bucket, Access Key ID, Secret, adres `https://commentary.em27code.com`, co ile wysyłać → Save → zaznacz „Publish automatically”.
4. Link dla komentatorów (`https://commentary.em27code.com/komentator-xxxx/index.html`) i kod iframe są pod spodem i w przycisku **🎙 Commentator link**. Żeby działał sam `https://commentary.em27code.com`, w Cloudflare → Rules → Redirect Rules dodaj przekierowanie ścieżki `/` na ten link.

**Zakładka Tracking:** Settings → **Commentator tracking tab**: wklej kod iframe (np. GeoRacing) albo sam adres. Ekran dostaje wtedy zakładki Dashboard / Tracking (klawisze D i T); puste pole ukrywa zakładkę.

## Dashboard i vMix na różnych komputerach (sieć lokalna)

1. Uruchom serwer z dostępem z sieci:
   - PowerShell: `$env:HOST="0.0.0.0"; npm start`
   - cmd: `set HOST=0.0.0.0 && npm start`
   - macOS/Linux: `HOST=0.0.0.0 npm start`
2. Zezwól na port 4310 w zaporze (Windows: Zapora Defender → reguła przychodząca TCP 4310, profil „Prywatna”).
3. Otwórz `http://<IP-komputera-z-dashboardem>:4310` z innego komputera.
4. Aby vMix widział przesłane grafiki, udostępnij katalog `data/assets` w sieci (np. udział SMB `\\DASHBOARD-PC\ssl-assets`, tylko do odczytu wystarczy) i wpisz tę ścieżkę w **Settings → Files & vMix paths**. Dashboard pokaże wtedy dla każdego pliku ścieżkę do użycia w vMix.

Bez ustawionego `DASHBOARD_PASSWORD` aplikacja nie pyta o hasło: używaj jej tak tylko w zaufanej sieci lokalnej. W internecie zawsze ustaw hasło i HTTPS.

### Trzy rodzaje ścieżek

- **Plik zapisany przez aplikację**: plik w `data/assets`, pokazany jako „Zapis”.
- **Adres podglądu**: `/api/assets/<id>/file`, serwowany przez backend. Przeglądarka nigdy nie czyta lokalnych ścieżek bezpośrednio.
- **Ścieżka dla vMix**: dla przesłanych plików budowana z ustawionego katalogu vMix; dla ręcznie wpisanych ścieżek (np. `D:\SSL\flag.png`, `\\VMIX-PC\grafiki\flag.png`) używana dosłownie.

Statusy: „Plik zapisany”, „Ścieżka dostępna” (serwer dashboardu odczytał plik i zrobił podgląd) oraz „Ścieżka niezweryfikowana” (zapisana, ale serwer nie ma do niej dostępu, więc „Podgląd niedostępny”). Dostępność pliku na komputerze vMix **nie jest** sprawdzana i nie jest tak oznaczana. Wpisana ścieżka zaczynająca się od skonfigurowanego katalogu vMix jest mapowana z powrotem na lokalny `data/assets`, więc podgląd działa.

## Deklaracje załóg i synchronizacja

### Co ustaliłem o źródle

Strona archiwalna `https://onb.sslgoldcup.com/qualify3/index.php/en/daily-weight-declaration` (stan z czerwca 2026) to lista Joomla/Fabrik:

- dane są w **tabeli HTML**; strona nie ładuje ich osobnym API i nie linkuje PDF-ów;
- kolumny: `Country | Sailing Date | Crews | Total Weight | Posted | (View)`;
- `Country` to kod organizatora (AUT, BEl, EST…), `Sailing Date` to `DD-MM` **bez roku**, `Posted` to `DD-MM HH:MM`;
- załoga jest w jednej komórce: `Imię Nazwisko (W:67.00) (J-23) -->Pozycja`, kolejne osoby bez separatora lub w nowych liniach;
- są wiersze grup dat (`11-06(7)`) i „No records”, a każdy wiersz ma link „View” do `.../details/67/<id>`.

Zastrzeżenie: z tego środowiska nie dało się pobrać surowego HTML (proxy odrzuciło połączenie z tym hostem), więc strukturę ustaliłem z wyrenderowanej treści strony listy i strony szczegółów. Dlatego importer szuka tabeli **po tekstach nagłówków**, a nie po klasach CSS czy pozycjach kolumn, i rozpoznaje osoby po wzorcu `(J-…) -->`. Weryfikacja na żywej stronie to pierwsza rzecz do sprawdzenia przyciskiem **Fetch now**. Jeśli serwer nie ma dostępu do strony, można ją zapisać w przeglądarce (Ctrl+S) i wczytać przyciskiem **Import saved HTML file**.

Importer: `server/src/importers/sslFabrikCrewList.ts`, rejestr: `server/src/importers/index.ts`. Kolejne zawody dostają nowy moduł z tym samym interfejsem `Importer.parse(body, { year, baseUrl })`.

### Jak działa synchronizacja

- Harmonogram działa w backendzie (sprawdzenie co 15 s, czy minął interwał; domyślnie 30 min), także po zamknięciu karty. Gdy serwer lub komputer jest wyłączony, nic nie jest pobierane.
- Jedno zadanie naraz: blokada w pamięci i rekord `running` w bazie (obejmuje też drugi proces na tej samej bazie).
- Ustawienia: URL, importer, wł./wył., interwał, strefa czasowa i rok wydarzenia (w sekcji Wydarzenie), „Pobierz teraz”, czas ostatniej próby, ostatniego sukcesu, następnej próby, status i opis błędu, historia z podsumowaniami.
- Pobranie (`fetch`, limit 20 s) → pełne parsowanie → zapis w jednej transakcji. Błąd sieci, HTTP lub parsowania nie zmienia żadnych danych.
- Node `fetch` nie korzysta z systemowego proxy HTTP. W sieci, która wymaga proxy, użyj importu zapisanego pliku.

### Zasady importu

- Data deklaracji to `Sailing Date` z rokiem wydarzenia, nigdy data pobrania.
- Import zapisuje tylko wartości źródłowe (`src_*`). Ręczne korekty (`ovr_*`) mają pierwszeństwo, nie są nadpisywane i można je cofnąć przyciskiem ↺. Rozbieżności trafiają do podsumowania jako konflikty.
- Import nie modyfikuje profili zawodników (zdjęcia, osiągnięcia, wartości domyślne) ani deklaracji z innych dni.
- Ponowny import tych samych danych nie tworzy duplikatów (klucz: wydarzenie + drużyna + dzień, w składzie znormalizowane nazwisko).
- Drużyny dopasowywane po kodzie, nazwie i aliasach; nieznane są zgłaszane, nie tworzone.
- Zawodnicy: identyfikator źródłowy (gdy istnieje), potem zapamiętane ręczne przypisania, potem znormalizowane imię i nazwisko w obrębie drużyny (wielkość liter, akcenty, odwrócona kolejność). Numer i pozycja nie służą do identyfikacji. Kilka pasujących osób oznacza „Niejednoznaczny”, bez łączenia. Nierozpoznane rekordy można przypisać lub utworzyć z nich profil.
- Osoba, która zniknęła ze źródła, jest usuwana ze składu, chyba że operator ją edytował; wtedy zostaje z oznaczeniem „Brak w źródle”.
- Wagi i inne zbędne dane nie są zapisywane.

## Jeden plik dla vMix (Excel z arkuszami)

Dashboard sam utrzymuje plik `data/assets/ssl-vmix.xlsx` z siedmioma arkuszami: **General** (bloki z tytułami: Event i Matchboard obok Weather, potem każda grafika ogólna z wersjami w kolumnach i na końcu harmonogram dnia; kolumny nazywają się literami, więc pole w vMix to kolumna + wiersz jak komórka w Excelu), **Teams** (wiersz na drużynę: grupa, miejsce, nazwy, ranking, grafiki), **Sailors** (wiersz na żeglarza: kapitan, miejsce w line-upie, deklaracja dnia, zdjęcie), **Line-up** (wiersz na drużynę: flaga, emblemat, tło line-upu, sponsorzy, potem miejsca na łodzi w kolejności z zakładki, każde z numerem, imieniem, nazwiskiem, pozycją, kapitanem i zdjęciem) **Results** (wiersz na drużynę w grupie), **Announcements** (wiersz na komunikat) i **People** (wiersz na osobę). Teams, Sailors i Results obejmują drużyny i grupy etapu wybranego w nagłówku dashboardu (pole „Stage”); ten sam etap ogranicza listy drużyn we wszystkich zakładkach i w danych JSON. Flagi (Flag small i Flag big) zawsze mają zaokrąglone rogi jak w projekcie (ok. 18% wysokości): dashboard zaokrągla każdą wgraną flagę, a przy pierwszym starcie nowej wersji także te wgrane wcześniej. Puste pola Background type 1 i 2 oraz Lowerthird photo i anthem drużyny dostają ścieżki PNG z generatora (Panel left, Square, Bar waves, Bar long); własny plik wgrany w to pole ma pierwszeństwo. Plik nadpisuje się w ciągu kilku sekund po każdej zmianie danych. W vMix dodaj go jako Data Source → Excel/CSV i wybierz arkusz. Ponieważ plik leży w folderze `data/assets`, udostępnienie tego folderu w sieci (patrz niżej) wystarcza, żeby vMix na innym komputerze go widział. Inne miejsce ustawisz zmienną `WORKBOOK_FILE`.

**Results prosto do vMix (bez mapowania Data Source).** W zakładce Results każda grupa ma pole „vMix input” (nazwa albo numer inputu z tytułem Group_overall_results_*) i przycisk **Send to vMix**. Dashboard przez Web API vMixa (w vMix: Settings → Web Controller) wpisuje do tytułu SUBTITLE (tytuł grupy), LOCATION (podtytuł, jeśli wpisany), nagłówki H1… (R1…), a w wierszu n: POS n, FLAG n (flaga mała), TEAM n, R1 n… i POINTS n, w kolejności tabeli. Kolumny wyścigów wypełnia od prawej, więc przy mniejszej liczbie wyścigów stoją przy Points (przy większej niż kolumn w tytule pokazuje ostatnie). Ustawia tylko pola, które ten input ma, a wiersze ponad liczbę drużyn czyści. Adres vMixa ustawiasz w Settings → Files & vMix paths (domyślnie `http://127.0.0.1:8088`, czyli vMix na tym samym komputerze co dashboard).

Jeden adres z wyborem arkusza jest też jako XML: `/xml/all`. W vMix: Data Source → XML, adres `http://<komputer>:4310/xml/all`, XPath np. `//sheet[@name='Teams']/row` (ekran JSON podaje XPath dla wybranego arkusza). Zbiorczy `/json/all` (nazwy arkuszy jako klucze) jest dla innych narzędzi; źródło JSON w vMix czyta tablicę obiektów, więc w vMix używaj adresów pojedynczych arkuszy, np. `/json/teams`. Ekran **JSON** pokazuje arkusze jak w Excelu: zakładki na dole, numery wierszy i kolumn, ścieżkę pliku i przycisk pobrania.

## JSON dla vMix

Przycisk **JSON** na ekranie Teams & crews pokazuje adresy do wklejenia w vMix (Data Sources → JSON). Każdy wiersz to płaski obiekt z samymi tekstami, a pola grafik zawierają ścieżkę, której ma użyć vMix (mapowanie z Settings, a bez niego lokalną ścieżkę pliku).

- `/json/teams`: drużyny z 11 grafikami.
- `/json/sailors`: żeglarze z deklaracji na dziś (bez deklaracji cały skład). Parametry: `?date=RRRR-MM-DD`, `?team=KOD`.
- `/json/fleets/<id>`: floty zestawu, 4 miejsca na flotę; nierozstrzygnięte miejsca mają etykietę zamiast kodu.
- `/json/captains`: kapitan każdej drużyny (imię, nazwisko, numer, pozycja, wyniki, zdjęcie) z flagą drużyny. Kapitana zaznacza się gwiazdką w składzie; `/json/teams` i `/json/sailors` też zawierają pola kapitana.
- `/json/weather`: aktualna pogoda (jeden wiersz).
- `/json/schedule`: harmonogram na dziś, `?date=RRRR-MM-DD` na inny dzień.
- `/json/people`: osoby do lowerthirdów, filtry `?role=Host commentator`, `?language=Polish`.

Ekran **JSON** pokazuje każde źródło jak arkusz: numery wierszy i numery kolumn z nazwą pola. Kliknięcie komórki pokazuje jej wiersz, kolumnę, nazwę pola i wartość.

Ekran **General graphics** zawiera pogodę, harmonogram dnia i osoby. Przycisk „+ 3 commentators” dodaje host, guest i on-water commentator dla wpisanego języka.

Jeśli vMix działa na innym komputerze, uruchom dashboard z `HOST=0.0.0.0` (patrz sekcja o sieci lokalnej).

## Matchboard SSL Gold Cup 2026

**Settings → Matchboard → Load SSL Gold Cup 2026 matchboard** (albo `npm run seed:goldcup`) tworzy 61 drużyn z kodami z matchboardu i po jednym zestawie flot na etap: Qualifying Series, 1/32, 1/16, 1/8, ćwierćfinały, półfinały i finał. Miejsca jeszcze nierozstrzygnięte (losowanie, wyniki wcześniejszych rund) zostają puste z etykietą, np. „R1 C1” albo „DRAW 3”. Ponowne uruchomienie niczego nie dubluje: drużyny z istniejącym kodem i zestawy o istniejącej nazwie są pomijane.

Obok `Matchboard/matchboard.png` dashboard eksportuje też `Matchboard/matchboard_final.png`: ten sam matchboard tylko z Final Series i większymi boksami (wiersz ok. 34 px zamiast 26), czytelniejszy jako overlay. Oba pliki powstają z tych samych wierszy, gwiazdek i podświetleń, więc nic nie wpisuje się dwa razy. W zakładce Matchboard przełącznik **Whole board / Final Series only** zmienia podgląd, a **Download Final Series PNG** pobiera plik. W vMix pokaż go inputem `ssl_matchboard_final` (klawisz **FINAL SERIES** na stronie A BEFORE); po każdym eksporcie dashboard odświeża go w vMix tak jak zwykły matchboard.

## Generator PNG (gradienty krajów)

Ekran **PNG generator** zastępuje ręczne eksporty z Illustratora. Każda drużyna ma do trzech wersji gradientu (V1, V2, V3), a każdy **element PNG** (prostokąt) mówi, której wersji używa.

- **Gradient:** suwak z punktami (klik w pasek dodaje punkt, przeciąganie przesuwa, strzałki ←/→ przesuwają o 1%, z Shift o 10%). Każdy punkt ma kolor (próbnik, HEX, R G B), przezroczystość i pozycję. Do tego kąt i odwrócenie ⇄.
- **Szybko:** dwa lub trzy kolory → „→ V1 V2 V3” tworzy wszystkie trzy wersje naraz (V1 pełny, V2 z przezroczystym początkiem, V3 przezroczysty na obu końcach). „Copy V…” i „Copy from team…” kopiują gotowy gradient.
- **Element PNG:** nazwa, nazwa pliku, wersja gradientu, szerokość × wysokość, zaokrąglenie rogów (px), dodatkowa przezroczystość, lustrzane odbicie, korekta kąta, obwoluta (grubość, kolor, przezroczystość; rysowana do środka, więc wymiar się nie zmienia; opcjonalnie gradientowa z własnym kątem) i fale Copacabana (wł./wył., przezroczystość, skala).
- **Obwoluta gradientowa:** zaznacz „Gradient” przy obwolucie elementu i ustaw jej kąt („Stroke ∠”, domyślnie −45°). Wszystkie takie elementy używają jednego gradientu z panelu „Stroke gradient” (domyślnie jak w `gradienty.ai`: zielony #00B15E → niebieski #0085E6, wygaszony na końcach); „Reset to gradienty.ai” przywraca go. Panele i `bar_waves` mają ją od startu (1 px).
- **Fale Copacabana:** zawsze ten sam kształt, przeniesiony 1:1 z `gradienty.ai` (czarne pasy, długość fali 81,111 px, rząd co 60,833 px). Element ustala tylko, czy ma fale, ich krycie (w pliku 10%) i skalę (100%, na małych elementach 53,3%).
- **Podgląd:** wszystkie elementy wybranej drużyny albo jeden element dla wszystkich drużyn, na szachownicy, ciemnym lub jasnym tle. Podgląd liczy ten sam kod co eksport, więc piksele są te same.

Eksport: przy włączonym **Auto export** pliki zapisują się w ciągu kilku sekund po zmianie do `data/assets/PNG generator/<KOD>/<KOD>_<plik>.png` (renderowane są tylko zmienione pliki, a pliki usuniętych elementów i zmienionych kodów są kasowane). Ponieważ to katalog `assets`, `sync-vmix` kopiuje je na komputer z vMixem, np. `C:\SSL-vMix\PNG generator\POL\POL_bar.png`. Ścieżki trafiają do arkusza **Teams** w `ssl-vmix.xlsx` (kolumny „PNG <element>”). „Export now” renderuje wszystko od nowa, „ZIP” pobiera komplet.

Na start generator dodaje 7 elementów z wymiarami i zaokrągleniami artboardów z `gradienty.ai` (929×75, 851×390 ×2, 802×102, 1130×75, 289×40, 210×134) i gradienty 11 drużyn odczytane z tej tablicy (MAR, MOZ, SEY, TAH, AUT, EST, SLO, BEL, LTU, NOR, SRB). Pozostałe drużyny czekają na swoje kolory.

### Zestaw neutralny

Kolumna **For** w tabeli elementów decyduje, w jakich barwach powstaje element: Teams (tylko drużyny), Neutral (tylko neutralne) albo Both (jedno i drugie). Elementy z „neutr” w nazwie lub nazwie pliku zostały przy aktualizacji jednorazowo oznaczone jako neutralne, pozostałe jako drużynowe. Neutralne elementy mają wypełnienie jak w finals-broadcast_ssl26_v2.ai (#1a1a1a, krycie 80%) i żółto-pomarańczową obwolutę w pełnym kolorze; wersja działa jak u drużyn (V1 pełna, V2 narasta, V3 narasta i zanika). Pliki trafiają do `PNG generator/NEUTRAL/NEUTRAL_<element>.png` i są w `/json/graphics` jako wiersz `NEUTRAL`. Kolumna **Gradient from** ustawia, z której strony zaczyna się gradient: lewa, prawa, góra albo dół (obwoluta obraca się razem z nim).

## Moduły

Settings → Modules włącza i wyłącza dwie części. Wybór zostaje po restarcie.

- **Tracking** (domyślnie włączony): trackery, wyścigi na żywo, Tracking GFX i mapa. Wyłączony zwalnia port trackerów (5004), nie zapisuje pozycji i nie pisze do vMixa, a menu pokazuje tylko listę eventów i zwykłe grafiki. Nagrane wyścigi zostają. Przełącznik działa dla całego dashboardu, na wszystkich komputerach.
- **3D** (tylko w programie Vanto, domyślnie wyłączony): kamery, powtórki i wyjście 3D. Wyłączony nie uruchamia żadnej sceny, więc nie używa karty graficznej. Można go też przełączyć na stronie On air → 3D.

## Wygląd panelu

Dashboard i panel 3D wyglądają i działają tak samo. **Czerwony = na antenie, zielony = gotowe albo PREVIEW, niebieski = włączone lub wybrane, bursztynowy = zwróć uwagę.**

- Pasek na górze każdej strony pokazuje, co jest na antenie, oraz czy działają vMix, trackery i 3D.
- Opcje stoją w sekcjach z nazwą i krótkim stanem obok. Kliknięcie w nagłówek zwija sekcję, a przeglądarka to pamięta.
- Długie strony (Settings, General graphics) mają działy w liście po lewej.

## Show control (dwa Stream Decki)

Zakładka **Show control** prowadzi wszystkie grafiki z dwóch Stream Decków XL. Deck 1 ma program (strona 1 „A BEFORE”, strona 2 „C–E AFTER / BREAK”), deck 2 wyścig (strona 11 „B RACE” z drużynami grupy z Fleets i żeglarzami wybranej drużyny według numeru na koszulce, strona 12 „EXTRAS”: komunikaty, bugi, L-bar, lineup LT). Dolny rząd jest wszędzie taki sam: HOME, ◀, ▶, FALLBACK, UNDO, ALL OUT, PANIC (drugie naciśnięcie w ciągu 3 s).

- Każdy klawisz woła `/api/show/do?a=<akcja>`. Dashboard wpisuje dane do tytułu przez Web API vMixa i wpuszcza go na jego overlay: wszystko na OV1 (nowa grafika zastępuje poprzednią), tylko scena przerwy na OV4. Plansza zdejmuje scenę przerwy, scena przerwy zdejmuje OV1. Klawisze nie pokazują stanu na antenie (bez feedbacku); OUT w dolnym rzędzie każdej strony zdejmuje OV1.
- Co jest na wizji, dashboard czyta z vMixa (XML), więc kolory klawiszy zgadzają się z vMixem, a UNDO przywraca poprzedni stan overlayów.
- Inputy są szukane po nazwie (`ssl_welcome`, `ssl_results_group_4`, `ssl_lineup_9`…; listę zmienisz w tabeli zakładki). Przycisk „Add placeholders” dodaje brakujące jako inputy Image z przezroczystym PNG. Dashboard nie zmienia niczego innego w vMixie, w tym ustawień wyjść.
- Scena przerwy `ssl_break` to input z warstwami. Dashboard co kilka sekund wstawia na zmianę day schedule i wyniki grup do warstwy planszy (`SetMultiViewOverlay`). Przycisk TICKER przełącza tekst tickera między wersją „przed wyścigiem” i „koniec dnia” (General graphics → Tickers).
- Pliki stron Companiona (5 plików, w tym FALLBACK, który steruje vMixem bez dashboardu) pobierasz z zakładki i importujesz w Companion → Import / Export.

## Lowerthirdy ze Stream Decka (Companion)

Zakładka **Lower thirds** to te same klawisze co na Stream Decku: kraj wybiera drużynę, pozycja na łódce pokazuje żeglarza z dzisiejszego składu (zdjęcie, flaga, emblem, imię i nazwisko, numer i pozycja), NEXT RESULT przełącza tylko dolną linię na kolejne best results, TEAM pokazuje drużynę, OUT zdejmuje grafikę.

- Gdy lowerthird jest na antenie, dashboard wysyła do vMixa tylko zmienione pola, więc tytuł nie schodzi z anteny, a grają animacje DataChange z GTZIP.
- Żeglarz ze zdjęciem idzie na `lowerthird_photo`, drużyna i żeglarz bez zdjęcia na `lowerthird_no_photo` (nazwy do zmiany w ustawieniach zakładki).
- W Companion: połączenie **Generic HTTP**, jeden klawisz z akcją GET na `http://<dashboard>/api/lt/key/$(this:page)/$(this:row)/$(this:column)`, skopiowany na wszystkie klawisze stron podanych w zakładce.
- Etykiety klawiszy (kody krajów, nazwiska na pozycjach, kolor wybranego kraju i tego, co na antenie) dashboard wysyła sam przez **HTTP remote control** Companiona, jeśli wpiszesz jego adres.
- Bezpośrednie adresy: `/api/lt/team?team=POL`, `/api/lt/sailor?team=POL&place=helm`, `/api/lt/next`, `/api/lt/out`.

## Floty

Zestaw flot (runda) należy do wydarzenia; drużyna może być w jednym miejscu danego zestawu, a różne zestawy dzielą te same drużyny inaczej. Flota ma cztery uporządkowane miejsca (ograniczenie także w bazie). Niepełna flota jest oznaczona jako niekompletna. Upuszczenie na zajęte miejsce otwiera wybór: jawna zamiana albo wolne miejsce. Alternatywy dla przeciągania: listy wyboru w pustych miejscach, ↑ ↓, przeniesienie do innej floty, ✕. Przeciąganie działa też z klawiatury (Tab do drużyny, spacja, strzałki, spacja).

## Tracking (zakładka Tracking)

Własny system trackingu jest częścią dashboardu: te same eventy, etapy, grupy i drużyny co w reszcie dashboardu.

- **Eventy** (Tracking → Events): lista wszystkich eventów z datami i liczbą wyścigów. **New event** pyta o nazwę, pierwszy dzień, liczbę dni (zwykle 5) i strefę czasową. Jeden event jest **bieżący** (Current): na nim pracuje cały dashboard, czyli grupy, składy, trackery, boje i grafiki vMix. Inny event można otworzyć i obejrzeć bez przełączania; „Make current” przełącza dashboard (nie w trakcie wyścigu).
- **Konfiguracja eventu** (Tracking → Event setup, klawisz C, też przycisk **Setup** na liście wyścigów) ma wszystko w jednym miejscu, w 7 krokach: Event, Participants, Groups, Trackers, Buoys, Course, Races. Po lewej widać, czego jeszcze brakuje. Działa dla każdego eventu, także następnego, zanim stanie się bieżący.
  - **Participants**: drużyny z bazy albo wklejona lista (`POL Poland` w każdej linii). Kliknięcie drużyny otwiera ustawienia: łódź, kolor na mapie, trackery, notatka, „Out of the event” (tylko w tym evencie) oraz nazwa, kod, przydomek i inne pisownie (w każdym evencie).
  - **Groups**: etapy i grupy, podział po kodzie albo losowanie, przeciąganie. Wyścigi, które się jeszcze nie zaczęły, same przejmują zmiany w grupach.
  - **Trackers**: w menu „⋯” rozdanie wolnych trackerów po kolei i zdjęcie wszystkich na nowy poranek. **Buoys**: standardowy zestaw jednym kliknięciem.
  - **Course**: trasa, którą dostaje każdy nowy wyścig. Bez niej nowy wyścig bierze trasę poprzedniego.
  - **Event** → „Start from another event” kopiuje uczestników, układ grup, boje i trasę z innego eventu.
- **Wyścigi eventu** są ułożone po dniach (Day 1, Day 2…), strona otwiera się na dzisiejszym. **Plan a day** dodaje cały dzień naraz: godzina pierwszego startu, odstęp, grupy i liczba wyścigów na grupę. Godziny są w strefie eventu.
- **Stany**: `Upcoming` (jeszcze nie można otworzyć), `Pre-start` (od 30 min przed startem, gdy słychać trackery; można już otworzyć), `Live` (po strzale startowym), `No signal` (pora na wyścig, ale żaden tracker się nie odezwał), `Replay` (po wyścigu, są zapisane pozycje), `No data` (po czasie, bez pozycji), `Cancelled`. Tę samą listę pokazuje SSL 3D.
- **Trackery zakładane codziennie rano**: zmiana trackera na łodzi albo boi dotyczy wyścigów, które dopiero będą. Zakończone zachowują swoje, więc ich replay się nie zmienia.
- **Zmiana w trakcie wyścigu** (padł tracker, boja przesunięta): dashboard pyta, od kiedy obowiązuje. „Changed just now” zostawia wszystko, co zapisał stary tracker albo stara pozycja boi, „It was wrong from the start” liczy cały wyścig od nowa.
- **Trackery bez zasięgu**: pozycje zapisane w trackerze i dosłane później są doliczane, z minięciami znaków. Gdy główny tracker milczy 9–20 s (dwa pominięte wysłania), wchodzi zapasowy, razem z tymi sekundami; na bojach po 20 s. Własny czas (5 s – 5 min): Tracking → Trackers → **Backup takes over**. Gdy boja jedzie na zapasowym, strona wyścigu pokazuje ostrzeżenie, a mapa rusza bojkę za nim.
- **Kolejność, mapa i grafiki pokazują jedną wspólną chwilę**: tyle sekund wstecz, ile trzeba, żeby każda łódź zdążyła wysłać pozycję (przy wysyłaniu co 5 s około 5 s). Dzięki temu łodzie nie zamieniają się miejscami tylko dlatego, że ich trackery nadają w innych momentach.
- **Łódź bez trackera na mecie**: czas mety wpisany w Split times albo w TRACKING GFX → Finish & split times kończy jej wyścig, także gdy trackery milczą.
- **Needs attention** na ekranie wyścigu: co wymaga reakcji, z przyciskiem, który to załatwia. Falstart („Score OCS” albo „It started fine”), łódź bez sygnału od 20 s, brak sygnału ze wszystkich łodzi naraz (sprawdź internet), boja bez sygnału od 2 min.
- **Shorten course** (przycisk w trakcie wyścigu): meta na bramce, przy znaku z łodzią komisji albo prosto na linię mety po wybranym znaku. Ranking, grafiki, player i 3D biorą to od razu. Pełna trasa zostaje w zakładce Courses.
- **Łódź, która nie dopłynęła**: po „Finish race” dashboard pokazuje łodzie bez wyniku i przycisk „Score DNF” albo „Enter its time”. Automatyczne wyniki idą, gdy każda łódź ma czas albo status.
- **Przerwany wyścig** (Abandon) nie ma wyników i znika z grafik. „Restore” przywraca go, wtedy ustawiasz nowy start.
- **Nagłówki TRACKING GFX** w evencie na innych łódkach niż SSL47 biorą nazwę eventu, dopóki nie wpiszesz własnej.
- **Wyścig = grupa z etapu** (Teams & results → Groups), łodzie = drużyny tej grupy. **New race** albo „Add race” przy etapie na stronie **Races** dodaje kolejny wyścig z drużynami, ich trackerami i kursem z poprzedniego wyścigu; „Every group” w tym samym menu robi to dla każdej grupy. Strona Races pokazuje wyścigi w zwijanych tabelach pogrupowanych po dniu, etapie albo stanie (start do edycji, sygnał, kurs, wyniki); „Setup” to lista tego, co jeszcze trzeba przygotować.
- **Trackers**: do 3 trackerów na drużynę (główny i zapasowe, automatyczne przełączanie). **Buoys & committee boat**: boje i łódź komisji z trackerem albo stałą pozycją (`-22.9068, -43.1729`, także z przecinkami dziesiętnymi albo `22°54.408'S 43°10.374'W`).
- **Live signals** (klawisz S): każda łódź i boja z każdym trackerem osobno, na żywo: ostatni GPS, pozycje na minutę, opóźnienie, bateria, dokładność GPS, zasięg GSM, prędkość, kurs, ostatni komunikat. Kliknięcie pokazuje surowe komunikaty, „Make main” zamienia główny tracker. Zasięg GSM trackery Queclink podają tylko w komunikacie statusu (GTINF).
- **Ekran wyścigu**: Control (start za 1/3/5/10 min, start teraz, general recall, koniec, wiatr, komunikaty, ranking na żywo), Boats, Courses (szablony, kursy zapasowe), Trackers, Split times, Results („Send to vMix results” wpisuje punkty do Teams & results → Results, w kolumnę numeru wyścigu, i ustawia drużyny po punktach). DNF, OCS i inne statusy oraz poprawione czasy są wspólne dla ekranu wyścigu i TRACKING GFX: ustawione w jednym miejscu działają w obu i w wynikach, Analytics (wiatr, start, legi, zwroty). Klawisze: 1–7 zakładki, P player, B/S/T/M/I strony, / szukaj.
- **Kursy zapasowe**: Courses → „Save as spare” albo „Copy”; „Use this course” przełącza jednym kliknięciem i przelicza ranking. Czasy poprawione ręcznie wracają razem ze swoim kursem, a „Next race” przejmuje całą listę.
- **Split times**: kolor mówi, jak pewne jest każde przejście znaku (sure, by hand, unsure, doubtful, not counted). Kliknięcie pokazuje ten moment na mapie; czas można potwierdzić albo poprawić.
- **What viewers see** (zakładka Control): włącza i wyłącza widzom ranking, splity, statystyki, kurs, nazwy znaków, laylines, ślady, etykiety i wiatr, dla jednego wyścigu albo wszystkich.
- **Obszar wyścigów** (New event albo Setup → Event → Race area): wyszukaj miejsce, przybliż mapę i zaznacz prostokąt, po którym pływają łodzie (od 100 m do 30 km). Vanto 3D robi z niego brzeg, góry i budynki.
- **Wyścig testowy** (Races → Test race): rozstaw na mapie linię startu, boje i bramki, ustaw wiatr, okrążenia i liczbę łódek. „Have it ready” daje od razu cały wyścig do odtwarzania, „Sail it live” puszcza go na żywo za minutę. Trasa zostaje przy evencie, wyścig nie trafia do wyników ani do publicznego playera, można go usunąć.
- **Próba generalna** (Races → ⋯ → Rehearsal): symulowane łodzie wybranej grupy płyną krótki wyścig na żywo, więc player, TRACKING GFX i feed 3D można sprawdzić bez trackerów. Taki wyścig nie trafia do wyników i można go usunąć.
- **Needs attention** (ekran wyścigu): lista tego, czego brakuje przed startem (kurs, pozycje boi, trackery, słaba bateria), z przyciskiem do poprawki; po starcie pokazuje falstart i pozwala wpisać OCS.
- **Put on TRACKING GFX**: jeden przycisk ustawia ten wyścig w TRACKING GFX oraz etap i grupę „Racing” w całym dashboardzie.
- Wyścig sam przechodzi w „started” o godzinie startu i sam się kończy, gdy wszystkie łodzie są na mecie albo mają status. Races → ⋯ → **Send results to vMix by itself** (domyślnie wyłączone) wpisuje wtedy punkty do Results.
- **Poprawianie czasów**: Results → kliknij czas przy znaku, wpisz np. `12:00`, Enter. Puste pole przywraca czas z trackera.
- **Player 2D**: `/player.html?race=ID` (pełny ekran, replay, do vMix Browser); bez `race` otwiera wyścig na żywo albo ostatni. Podkład mapy pobiera serwer dashboardu (OpenStreetMap, Esri), więc potrzebuje internetu; bez niego player działa na jednolitym tle. Stats: opis wyścigu, wykres miejsc i strat, czas prowadzenia. „Compare boats” porównuje 2–4 łodzie, a w ustawieniach mapy jest obrót do wiatru i pomiar odległości.
- **Moduł na stronę www** (`/live`): mapa, ranking, powtórki i lista wyścigów w jednej ramce iframe. Kod do skopiowania: Tracking → Import & outputs. Pokazuje wyścig na żywo albo ostatni, `?race=ID` ustawia konkretny. Domyślnie wymaga hasła jak reszta; „Open to the public” otwiera go dla wszystkich (bez trackerów, baterii i prób generalnych), a panel dalej pyta o hasło.
- **TRACKING GFX** czyta te wyścigi: On air → Tracking GFX → Data source „This dashboard's tracking”.
- **Lista trackerów** (Tracking → Trackers → All trackers): **Add tracker** albo **Paste a list** (wiersze z Excela z nagłówkami, kolumny w dowolnej kolejności). Do działania wystarczy IMEI. Reszta pomaga w obsłudze: nasz numer z naklejki (bez powtórzeń), telefon i numer karty SIM, operator, PIN, ważność, numer seryjny, stan i notatka. Tracker w naprawie albo zgubiony nie jest proponowany do łodzi i boi. Numer karty (ICCID) trackery GL300 podają same w komunikacie statusu; gdy różni się od wpisanego, lista to pokazuje. Danych SIM nie ma w playerze, na stronie publicznej ani w feedach.
- **Profil trackera** (Event setup → Trackers → All trackers → **Set profile**, albo kliknięcie w kolumnie Profile): co ile sekund tracker zbiera pozycję i po ile pozycji wysyła w jednej wiadomości. `1x1` = co sekundę i od razu, `1x8` = co sekundę, paczka 8 pozycji co 8 s, `30x1` = co 30 s i od razu. Osobno dla łodzi, boi, wszystkich albo jednego trackera; do 15 pozycji w wiadomości (limit Queclinka).
  - Dashboard wysyła komendę `AT+GTFRI` połączeniem, którym tracker się zgłasza: od razu, gdy jest połączony po TCP, a po UDP przy najbliższej wiadomości (do 5 prób). Lista pokazuje, czy tracker potwierdził, i co naprawdę robi (zmierzone z odebranych pozycji). Bez odpowiedzi można skopiować komendę do SMS-a.
  - Obsługiwane: GL320M/GL320MG i GL300. Dla GL300W i GV600M nie mamy pewnego układu komendy, więc dashboard nic do nich nie wysyła, tylko mierzy. Komenda ustawia cały raport cykliczny: raport przy zmianie kursu i wykrywanie ruchu zostają wyłączone. Inne hasło trackera niż fabryczne wpisuje się w jego karcie.
- **Studio i chmura**: patrz [niżej](#studio-i-chmura).
- **Trackery** (Queclink) wysyłają na port TCP/UDP `TRACK_PORT` (domyślnie 5004; `0` wyłącza). Adres serwera w trackerze = adres tego komputera.
- **Feed 3D (Unreal)**: `ws://<host>/feed/v1?race=ID` – opis w [docs/FEED-3D.md](docs/FEED-3D.md). API w stylu Georacing: `/gr?event=own&data=races`.
- **Import archiwum Georacing**: Tracking → Import & outputs (przeciągnij zip) albo `npm run import:georacing -w server -- <plik.zip>`. Wyścigi trafiają do istniejących etapów i grup („Race 2 - Group D” → grupa D, wyścig 2), łodzie do drużyn po kodzie kraju. Ponowny import niczego nie dubluje.

## Studio i chmura

Dwa dashboardy, ta sama aplikacja. **Studio** steruje vMixem i zasila 3D po sieci lokalnej. **Chmura** ma stały adres: odbiera trackery i pokazuje publiczny player 2D (`/live`). Oba liczą wyścig z tych samych pozycji.

**Serwer w chmurze** (VPS z Dockerem, domena wskazująca na jego adres, otwarte porty 80, 443 i 5004 TCP/UDP):

```bash
git clone https://github.com/adamem27/ssl-vmix-dashboard.git && cd ssl-vmix-dashboard/cloud
cp .env.example .env        # wpisz domenę i hasło
docker compose up -d --build
```

HTTPS ustawia się sam (Caddy). W trackerach wpisz adres serwera i port 5004.

**Studio**: Tracking → Import & outputs → „Cloud: trackers and public player”: adres `https://…` i hasło. Dashboard łączy się na zewnątrz (`/relay/v1`), więc w routerze nic nie otwierasz.
- Po przerwie w internecie dostaje brakujące wiadomości trackerów od miejsca, w którym skończył. Pierwsze połączenie pobiera ostatnie 2 godziny.
- `STUDIO_COPY=1` (ustawione w zestawie) robi z chmury kopię studia: wydarzenia, drużyny, flagi, grupy, boje, trasy, starty, DNF i kary przechodzą tam po każdej zmianie i **zastępują** to, co tam było. Telefony, PIN-y kart, załogi i grafiki nie są wysyłane. Bez tej zmiennej chmura przekazuje tylko trackery i zachowuje własne dane.
- Przełącznik „Open to the public” w studiu działa też w chmurze. Kod iframe w studiu ma od razu adres chmury.
- Player w chmurze ma pozycje, które sam odebrał. Archiwum zaimportowane w studiu nie jest tam wysyłane.
- Kopii może używać jeden dashboard naraz; zapasowy przejmuje ją po 30 s ciszy głównego.

**Wspólny czas**: Tracking GFX → Delay and 3D (0–30 s) opóźnia overlay, a SSL 3D (od 0.13) bierze tę samą wartość. Pod suwakiem widać, czy 3D pokazuje tę samą chwilę i ile sekund potrzebuje najmniej (przy trackerach nadających co 5 s około 10 s). Kamery opóźnia się o tyle samo w vMixie.

**Adres dla innych komputerów** (3D, Companion, przeglądarka operatora) jest w Import & outputs → „This dashboard on other computers”.

## Architektura

```
server/   Node + TypeScript, Fastify, better-sqlite3, zod, cheerio
  src/db/migrations.ts       schemat i migracje
  src/services/              logika: zasoby, ścieżki, drużyny, zawodnicy, floty, deklaracje, import, sync, demo
  src/importers/             moduły importu źródeł
  src/app.ts                 API REST (/api/...) + serwowanie zbudowanego UI
  test/                      vitest
  fixtures/demo-crew-list.html  testowa strona DEMO
web/      React + TypeScript + Tailwind (Vite), TanStack Query, dnd-kit
```

Model danych: `events`, `teams` (kod, aliasy), `assets` (właściciel + slot, plik przesłany lub ścieżka, wymiary, status), `sailors` (profil + domyślna pozycja i numer), `sailor_source_aliases`, `fleet_sets` → `fleets` → `fleet_slots`, `declarations` (wydarzenie + drużyna + dzień) → `declaration_members` (wartości źródłowe i ręczne osobno), `sync_runs`, `settings`. Identyfikatory to UUID.

Pod przyszły eksport (profile JSON / Google Sheets dla grafik) model już daje: wybór drużyny, floty, zawodnika i dnia, skuteczne wartości pól (`COALESCE(ovr, src)`) oraz ścieżki dla vMix w każdym zasobie. Samego kreatora eksportu jeszcze nie ma.

## Ograniczenia tej wersji

- Importer nie był uruchomiony na surowym HTML żywej strony (patrz wyżej); jest przetestowany na odtworzonej strukturze i na fragmentach tekstu z tej strony.
- Brak logowania i uprawnień; jedno aktywne wydarzenie.
- Zmiana katalogu zasobów odbywa się zmienną środowiskową, nie z interfejsu.
- Bez modułu Commentator, edycji `.gtzip`, sterowania vMix, kreatora eksportu i integracji z Google.
