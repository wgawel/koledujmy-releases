# Śpiewajmy – serwer sesji

Serwer pośredniczy między aplikacją prowadzącego a gośćmi w **sesji globalnej** (bez wspólnego Wi-Fi).
Udostępnia stronę dla gości i połączenie WebSocket `/ws` na porcie **8090**.

## Wystawienie do internetu
Goście łączą się przez HTTPS, więc port 8090 trzeba wystawić przez reverse proxy z certyfikatem,
np. `https://spiewajmy.twojadomena.pl` → `http://<adres HA>:8090`, **z obsługą WebSocket**
(NGINX Proxy Manager: zaznacz „Websockets Support”; Cloudflare Tunnel obsługuje WebSocket domyślnie).

Ten adres wpisz w aplikacji: *Ustawienia → Adres serwera sesji globalnej*.

Sprawdzenie działania: `https://…/health` zwraca `{"ok":true,…}`.

## Śpiewnik w przeglądarce (iPhone)
Strona główna `https://…/` pozwala wybrać: Android (pobranie APK, także pod `/android`), iPhone albo przeglądarkę.
Pod adresem `https://…/app/` działa cały śpiewnik jako aplikacja internetowa (PWA).
Na iPhonie: otwórz adres w Safari → *Udostępnij* → *Do ekranu początkowego*. Po pierwszym uruchomieniu działa bez internetu
i aktualizuje się sama po aktualizacji dodatku.

## Propozycje pieśni (panel administratora)
Użytkownicy mogą z edytora w aplikacji wysłać nową pieśń albo poprawkę istniejącej. Propozycje czekają w panelu
`https://…/admin`, a w Home Assistant pojawia się powiadomienie.

## Urządzenia i statystyki
Aplikacje zgłaszają się po zgodę na śpiewniki. W panelu `https://…/admin` → *Urządzenia* (potrzebne `admin_password`) wyłączysz śpiewnik,
zablokujesz urządzenie albo wyłączysz na nim aplikację. *Statystyki* pokazują dane tylko z urządzeń, których użytkownicy się zgodzili.
Miasto pojawia się po włączeniu w Cloudflare „Add visitor location headers”; bez tego widać sam kraj.
Dane są w dodatku (`/data/urzadzenia`, `/data/zasady.json`): odinstalowanie dodatku je usuwa, aktualizacja nie.

## Dawny adres
Pod adresem zaczynającym się od `koledujmy.` serwer pokazuje tylko informację o nowym adresie. Obie domeny kieruj na ten sam port.

## Konfiguracja dodatku
- `admin_password` – hasło do panelu (co najmniej 8 znaków; najlepiej długie, losowe).
- `github_token` – token GitHub (fine-grained) z dostępem *Contents: Read and write* tylko do repozytorium
  z pieśniami (`wgawel/spiewajmy-songs`) – nie daje dostępu do kodu aplikacji. Bez niego propozycje można przeglądać,
  ale nie przyjmować.
- `github_repo`, `github_branch` – repozytorium i gałąź z pieśniami (domyślnie `wgawel/spiewajmy-songs`, `main`).
- `notify_service` – opcjonalnie usługa powiadomień, np. `notify.mobile_app_moj_telefon`
  (powiadomienie w panelu HA pojawia się zawsze).
- `public_url` – adres tej strony widoczny z internetu; prowadzi do niego link w powiadomieniu
  (domyślnie `https://spiewajmy.gaw.ovh`).

Przyjęcie propozycji zapisuje plik `songs/…/….cho` w repozytorium; nowe pieśni trafiają do `songs/nad/`.
Po zbudowaniu zestawu pieśni (kilka minut) aplikacje pobiorą zmianę same.
