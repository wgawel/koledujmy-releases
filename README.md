# Kolędujmy – wydania

Pliki APK aplikacji **Kolędujmy** (śpiewnik kolęd z chwytami i wspólnym śpiewaniem) są w zakładce
[Releases](https://github.com/wgawel/koledujmy-releases/releases). Aplikacja sama sprawdza i instaluje aktualizacje.

## Serwer sesji globalnej
Folder `koledujmy-server` to dodatek Home Assistant (i zwykły obraz Docker):

- **Home Assistant:** Ustawienia → Dodatki → Sklep z dodatkami → ⋮ → Repozytoria → dodaj
  `https://github.com/wgawel/koledujmy-releases`, zainstaluj „Kolędujmy – serwer sesji”.
- **Docker:** `docker build -t koledujmy-server --build-arg BUILD_FROM=node:22-alpine https://github.com/wgawel/koledujmy-releases.git#main:koledujmy-server`
  i `docker run -d -p 8090:8090 --restart unless-stopped koledujmy-server`
  (w obrazie `node:22-alpine` polecenie `apk add nodejs npm` niczego nie zmienia).

Szczegóły: [koledujmy-server/DOCS.md](koledujmy-server/DOCS.md).
