# Rokkiralli Garage

Privat app för Rokkiralli-bilar: bilregister, setup-databas, reservdelar, kostnader, jämförelser, effektmätning (kamera + GPS), förarhistorik och tävlingsresultat. Språk: svenska, suomi, English.

## Så fungerar den

- Ren webbapp, ingen server. Den publiceras med GitHub Pages direkt från grenen `main`.
- Konton (användarnamn + lösenord, ingen e-post) och all data sparas **på den enhet du använder**, i webbläsarens lagring (IndexedDB). Lösenord sparas aldrig i klartext (PBKDF2-SHA256, unikt salt).
- Ingen synkronisering mellan enheter. Flytta data med **Konto → Exportera allt** och **Konto → Importera kontobackup**.
- Tävlingsresultat visas från sparade källor i `result-cache/` och via länkar till rokkiralli.info.

## iPhone

Öppna adressen i Safari → Dela → Lägg till på hemskärmen. Rensar du Safaris webbplatsdata försvinner garaget, så exportera en backup ibland.

## Filer

- `index.html` – appen
- `local-backend.js` – lokal kontotjänst som ersätter den tidigare Netlify-servern
- `accounts.js`, `account-store.js`, `account-sync.js` – konton och lagring
- `translations.js`, `preferences.js` – språk och utseende
- `power.js`, `results.js`, `drivers.js` m.fl. – appens vyer
