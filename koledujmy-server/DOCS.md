# Kolędujmy – serwer sesji

Serwer pośredniczy między aplikacją prowadzącego a gośćmi w **sesji globalnej** (bez wspólnego Wi-Fi).
Udostępnia stronę dla gości i połączenie WebSocket `/ws` na porcie **8090**.

## Wystawienie do internetu
Goście łączą się przez HTTPS, więc port 8090 trzeba wystawić przez reverse proxy z certyfikatem,
np. `https://koledujmy.twojadomena.pl` → `http://<adres HA>:8090`, **z obsługą WebSocket**
(NGINX Proxy Manager: zaznacz „Websockets Support”; Cloudflare Tunnel obsługuje WebSocket domyślnie).

Ten adres wpisz w aplikacji: *Ustawienia → Adres serwera sesji globalnej*.

Sprawdzenie działania: `https://…/health` zwraca `{"ok":true,…}`.
