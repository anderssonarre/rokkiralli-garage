# Rokkiralli Garage – komplett Netlify-paket

Innehåller språkval FI/SV/EN, valbar bakgrund, eget bildgalleri per konto, Rokkiralli-logga, appikoner (192/512, maskable, Apple Touch), manifest, hemskärmsstöd och alla tidigare appvyer. Konton använder hashade lösenord och säkra sessionscookies. Netlify Database lagrar konton; Netlify Blobs lagrar bilder och video.

## Installation med alla funktioner

Det här är ett komplett källkodspaket, inte enbart statiska filer för anonym Netlify Drop. Lägg hela mappen i ett privat GitHub-repository och importera detta i Netlify. Netlify läser netlify.toml: byggkommando `npm run build`, publiceringsmapp `public`. Paketet kräver en Netlify-plan med stöd för Netlify Database; användningen kan kosta krediter.

1. Skapa eller välj ett Netlify-projekt. Aktivera privat projektåtkomst/team-login före publicering. Vanligt gemensamt sidlösenord räcker inte för denna version eftersom servern behöver Netlifys verifierade användaridentitet.
2. Anslut det privata repositoryt. Netlify installerar beroenden, skapar databas och kör SQL-migrationen vid deploy.
3. Öppna sidan, logga in genom Netlifys privata åtkomst och skapa sedan appens användarnamn och lösenord. Spara återställningskoden.
4. På iPhone: öppna adressen i Safari → Dela → Lägg till på hemskärmen. Appikonen följer med.

Servern nekar åtkomst om privat Netlify-inloggning saknas. Ändra inte detta till att lita på identitetsheaders från webbläsaren. Bilder levereras enbart genom inloggade konton. Test-/förhandsversioners bildlagring är separerad från produktion.

## Flytta befintliga uppgifter

Konton och lösenord på ChatGPT-webbplatsen flyttas inte automatiskt. I den gamla appen: Konto → Exportera allt. Skapa ett konto i Netlify-versionen och välj Konto → Importera kontobackup. Kontrollera att synkroniseringen blir klar. Behåll backupfilen privat eftersom den innehåller dina data.

## Kontroller

`npm ci`, `npm test`, `npm run build`.
Kontotesterna körs mot en lokal PostgreSQL-motor. Netlify Blobs och privat Netlify-inloggning behöver även kontrolleras på det driftsatta projektet. Ingen Netlify-publicering eller ändring av befintlig sajt har gjorts genom att skapa detta paket.

Enbart public-mappen i Drop saknar kontoservern. Använd hela projektet via Netlifys byggflöde för alla funktioner.
