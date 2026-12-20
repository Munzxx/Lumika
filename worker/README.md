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

## Ook voor Moneybird (alleen nodig als de browser het weigert)

Lumika probeert Moneybird eerst rechtstreeks vanuit je browser. Of Moneybird dat toestaat staat niet in de documentatie. Als je in Lumika de melding krijgt dat de browser geen antwoord kreeg, vul dan bij *Moneybird* het adres van deze Worker in. Zet daarvoor de nieuwste `worker/src/index.js` online (stap 3 hierboven, opnieuw plakken en *Deploy*); de adressen en instellingen blijven hetzelfde.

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
