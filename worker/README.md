# Lumika bunq-Worker

Een heel klein programma dat op Cloudflare draait en een paar bunq-aanroepen voor Lumika doorgeeft. Het is nodig omdat bunq geen aanvragen rechtstreeks vanuit een webpagina beantwoordt.

**Wat het wel en niet doet**

- Het geeft alleen deze aanroepen door aan bunq: registreren (installation, device-server, session-server), rekeningen lezen en transacties lezen. Alles anders wordt geweigerd. Er kan niets mee worden betaald.
- Het bewaart niets: geen database, geen logboek van je aanvragen, geen eigen sleutels.
- Je API-sleutel gaat wel door de Worker heen op weg naar bunq. Draai daarom je **eigen** Worker op je **eigen** Cloudflare-account en gebruik geen Worker van iemand anders.
- De handtekeningen van de aanvragen maakt Lumika zelf in je browser.

## Opzetten (eenmalig, ongeveer 10 minuten)

De namen van knoppen in Cloudflare kunnen iets afwijken van wat hier staat.

1. Maak een gratis account op cloudflare.com en ga naar **Workers & Pages**.
2. Kies **Create** en maak een Worker met de naam `lumika-bunq-proxy` (de standaardtekst mag blijven staan, je vervangt die zo).
3. Kies **Edit code**, verwijder alles en plak de volledige inhoud van `worker/src/index.js`. Kies **Deploy**.
4. Open het adres van je Worker (iets als `https://lumika-bunq-proxy.jouwnaam.workers.dev`) in je browser. Je ziet `{"ok":true,"service":"lumika-bunq-proxy","environment":"production"}`. Dan werkt hij.
5. Optioneel, onder **Settings, Variables**: zet `ALLOWED_ORIGIN` op het adres waar je Lumika opent (zonder slash aan het eind), zodat alleen die pagina de Worker kan gebruiken. Laat je het leeg, dan mag elke pagina de Worker aanroepen; zonder jouw bunq-sleutel kan niemand daar iets mee.
6. Maak in de bunq-app een API-sleutel (Profiel, Beveiliging en instellingen, Ontwikkelaars) en laat hem vanaf elk IP-adres werken. Cloudflare heeft geen vast adres.
7. Open Lumika, ga naar **Import**, vul het adres van de Worker en de sleutel in en kies **Koppel bunq**.

Wil je eerst oefenen met de testomgeving van bunq? Zet dan `BUNQ_ENV` op `sandbox`.

## Moneybird zonder Cloudflare: Google Apps Script

Lumika probeert Moneybird eerst rechtstreeks vanuit je browser. Weigert de browser dat (melding: "Je browser kreeg geen antwoord van Moneybird"), dan heb je een klein doorgeefadres van jezelf nodig. Zonder Cloudflare kan dat met een **Google Apps Script** in je eigen Google-account. Het kost niets en heeft geen betaalaccount nodig. Elke gebruiker maakt zijn **eigen** script in zijn **eigen** Google-account; deel er geen met anderen.

**Wat het wel en niet doet**

- Het doet alleen leesaanroepen (GET) naar Moneybird, voor dezelfde vaste lijst: administraties, contacten, verkoopfacturen, inkoopfacturen, bonnen, bankrekeningen, banktransacties en btw-tarieven. Alles anders wordt geweigerd. Er kan niets mee worden gemaakt, gewijzigd, betaald of verwijderd.
- Het bewaart en logt niets: geen blad, geen database, geen eigen bijhouden. Je Moneybird-token zit in elke aanvraag, wordt voor die ene aanroep gebruikt en daarna vergeten.
- Het script staat open voor "Iedereen met de link", want anders kan je browser het niet aanroepen. De link geeft niemand iets van jou: er staat geen token of gegeven in. Iemand met de link kan het alleen gebruiken met een eigen Moneybird-token, voor zijn eigen Moneybird. Deel de link toch niet.
- Google geeft per dag een grens aan het aantal aanroepen naar buiten die een script mag doen. Een ophaalronde van Lumika gebruikt er tientallen tot een paar honderd. Controleer de actuele grenzen zelf bij Google; ze kunnen wijzigen. Is de grens bereikt, dan wacht Lumika en probeert het opnieuw, of je probeert het de volgende dag.

**Opzetten (eenmalig, ongeveer 5 minuten, het beste op een computer)**

De namen van knoppen bij Google kunnen iets afwijken van wat hier staat.

1. Ga naar **script.google.com** en log in met je eigen Google-account. Kies **Nieuw project**.
2. Klik bovenin op "Naamloos project" en noem het bijvoorbeeld `Lumika Moneybird`.
3. Verwijder in `Code.gs` alle tekst en plak de volledige inhoud van `worker/apps-script/Code.gs`. Kies **Opslaan** (het diskettepictogram).
4. Kies rechtsboven **Implementeren, Nieuwe implementatie**. Klik op het tandwiel naast "Type selecteren" en kies **Web-app**. Vul in:
   - Beschrijving: `Lumika`
   - Uitvoeren als: **Ik** (je eigen account)
   - Wie heeft toegang: **Iedereen**
5. Kies **Implementeren**. Google vraagt toestemming ("Toegang autoriseren"). Het script wil "verbinding maken met een externe service"; dat is Moneybird. Kies je account. Zie je "Google heeft deze app niet geverifieerd", kies dan **Geavanceerd** en **Ga naar Lumika Moneybird (onveilig)**. Dat is je eigen script, dus dat is goed. Kies **Toestaan**.
6. Kopieer de **URL van de web-app**. Die eindigt op `/exec`. Open hem in je browser: je ziet `{"ok":true,"service":"lumika-moneybird-relay","version":1}`. Dan werkt het.
7. Open in Lumika **Importeren**, plak het adres in het veld *Adres van je Google-script of Worker*, vul je Moneybird-token in en kies **Verbind met Moneybird**.

Lumika bewaart dit adres niet. Op je telefoon plak je het dus opnieuw; stuur het adres daarom eenmalig naar jezelf (bijvoorbeeld in een notitie). Het adres is geen geheim, maar deel het niet.

**Als je de code later vervangt:** kies **Implementeren, Implementaties beheren**, klik op het potlood, kies bij "Versie" **Nieuwe versie** en **Implementeren**. Anders blijft de oude code draaien. Het adres blijft hetzelfde.

**Als het niet lukt**

- "Je Google-script gaf geen bruikbaar antwoord": het script staat niet op *Iedereen*, of de code is niet de nieuwste, of het adres is het van een ander script. Controleer stap 4 en stap 6.
- "Geen verbinding met je Google-script": het adres klopt niet, of je blokkeert verbindingen met Google.
- "Dit is niet het adres van een Google-script": gebruik de URL die eindigt op `/exec`, niet `/dev`.

## Moneybird met een Cloudflare Worker (alternatief)

Dit is een alternatief voor het Google-script hierboven. Lumika probeert Moneybird eerst rechtstreeks vanuit je browser. Of Moneybird dat toestaat staat niet in de documentatie. Als je in Lumika de melding krijgt dat de browser geen antwoord kreeg, vul dan bij *Moneybird* het adres van deze Worker in. Zet daarvoor de nieuwste `worker/src/index.js` online (stap 3 hierboven, opnieuw plakken en *Deploy*); de adressen en instellingen blijven hetzelfde.

- De Worker geeft voor Moneybird alleen **leesaanroepen (GET)** door: administraties, contacten, verkoopfacturen, inkoopfacturen, bonnen, bankrekeningen, banktransacties en btw-tarieven. Alles anders wordt geweigerd; er kan niets mee worden gewijzigd of verwijderd.
- Je token gaat in de aanroep mee en wordt niet bewaard of gelogd. Gebruik daarom ook hiervoor je **eigen** Worker.
- Controle: het adres van de Worker toont nu ook `"moneybird":true`.

## Gratis grens

Cloudflare's gratis laag staat per dag een groot aantal aanvragen toe; een ophaalronde van Lumika gebruikt er hooguit tientallen. Controleer de actuele voorwaarden zelf op cloudflare.com, ze kunnen wijzigen.

## Wat nog niet is gecontroleerd

Lumika 4.0 is getest met een nagebouwde bunq, niet met het echte bunq. Controleer na het koppelen:

1. Het koppelen lukt en je rekening staat in de lijst. Lukt het niet, dan noemt de melding de stap en wat bunq antwoordde.
2. De datum van een recente avondbetaling klopt met je bunq-app. Bunq noemt zijn tijden UTC; Lumika rekent om naar Nederlandse tijd.
3. Het aantal opgehaalde transacties klopt met de bunq-app over dezelfde periode.
4. Pagina's die in Claude als artifact draaien mogen mogelijk geen verbinding met een Worker maken. Zie je "geen verbinding", terwijl het adres klopt, laat het dan weten.

## Ontwikkelen

`npm test` draait de Worker tegen een nagebouwde bunq (`tests/unit/worker.test.js`, `tests/unit/bunq.test.js`).
