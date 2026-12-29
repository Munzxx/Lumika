# Lumika

Boekhouden voor kleine ondernemers, in je browser. Een kern (verkoop, facturen met PDF en mailen via Gmail, uitgaven, terugkerende boekingen, privé-boekingen, contacten, import van webshop- en bankbestanden, btw per kwartaal, KOR-meter, CSV-export) met modules die je per bedrijf aan- of uitzet:

| Module | Voor wie | Wat het toevoegt |
| --- | --- | --- |
| Uren | zzp'ers | urenregistratie per activiteit |
| Webshop | webwinkels | omzet per regio, transactiekosten bij verkopen |
| Verhuur | verhuur van een loods of pand | objecten en huurders, elke maand automatisch een huurfactuur |
| Transport | klein transportbedrijf | voertuigen, ritten, opbrengst, kosten en kosten per kilometer |

**Je gegevens staan in één versleuteld bestand op een plek die jij kiest**: je eigen Google Drive of een bestand op je computer. Er is geen server van Lumika en geen account. Alleen jij kunt het bestand openen, met je wachtwoord of herstelcode. Maak daarnaast regelmatig een back-up via *Instellingen*.

> Lumika is een hulpmiddel voor je administratie en geen belastingadvies. Controleer de regels zelf of met je boekhouder; niet alles is gecontroleerd tegen een officiële bron.

## Importeren uit je webshop en bank

Onder *Bank, Importeren* lees je CSV-bestanden in. Lumika herkent ze zelf en toont eerst een controlelijst. Je omzet komt alleen uit de Shopify-bestellingen; de rest wordt daaraan gekoppeld of levert kosten en privé-boekingen op.

| Bestand | Waar haal je het |
| --- | --- |
| Shopify-bestellingen | Orders, Export, CSV voor Excel of andere programma's |
| Mollie-afrekening | Rapporten, Afrekeningen, download als CSV |
| Shopify-uitbetalingen | Finance, Payouts, Export |
| PayPal-transacties | Activiteit, Alle transacties, download-icoon, CSV |
| Bankbestand | bunq: CSV met komma's; ING: CSV met puntkomma's. Je kiest zelf zakelijke of privérekening |
| Google Ads | Facturering, Transacties, rapport downloaden (Engels). Alleen volledige, afgelopen maanden |

Dezelfde bestanden opnieuw inlezen boekt niets dubbel.

## Dashboard en Bank

Het **Dashboard** toont widgets; met de knop *Widgets* kies je welke. Op de pagina **Bank** blijven al je transacties staan. Met *Koppelen* hang je een betaling aan een uitgave (of maak je er een, met een bon), een bijschrijving aan één of meer verkopen, of markeer je hem als *Overig* (met reden) of *Privé*. De bank maakt nooit zelf omzet.

## Bonnen

Op de pagina *Bonnen* maak je een foto van een bon of factuur (op je telefoon ook via de plusknop onderaan). Koppel de bon aan een uitgave, boek hem als nieuwe uitgave, of kies hem bij een bankafschrijving in de import. Foto's blijven in de browser waarin je ze maakte (op een ander apparaat zie je dan alleen de gegevens van de bon; foto's in de kluis komen in 6.1) en gaan mee in je back-up (met het vinkje bij Instellingen). Bewaar het papieren origineel voorlopig ook. Privé-stortingen en -opnamen staan op de pagina *Privé* en tellen niet mee voor omzet, kosten, winst of btw.

## Moneybird laden

Op de pagina *Importeren* kun je je boekhouding uit Moneybird laden: contacten, verkoopfacturen, inkoopfacturen en bonnen (als uitgaven) en banktransacties. Je maakt in Moneybird een persoonlijk API-token (rechten: verkoopfacturen, documenten, bank, instellingen) en plakt het in Lumika. Het token blijft in het geheugen van de pagina en is na het ophalen vergeten; Lumika leest alleen. Je krijgt eerst een controlelijst, met wat er is overgeslagen en waarom. Opnieuw laden boekt niets dubbel. Verwijder het token in Moneybird als je klaar bent. Weigert je browser de verbinding, maak dan je eigen doorgeefadres: een klein Google-script in je eigen Google-account (geen kosten, geen Cloudflare) of een Worker (`worker/README.md`).

## Assistent

Op de pagina *Assistent* (sterretje rechtsboven) zet je een klein AI-model aan dat op je eigen apparaat draait, in de browser (WebGPU, bijvoorbeeld Chrome of Edge op een computer). Het model wordt eenmalig gedownload en je gegevens gaan nergens heen. De assistent stelt een soort en btw-tarief voor bij uitgaven met de soort Overig en bij betalingen zonder boeking, en beantwoordt vragen over je cijfers. Jij kiest per regel en bevestigt; bedragen rekent Lumika zelf uit. Een klein model kan zich vergissen, dus controleer wat het voorstelt.

## Bankkoppeling (bunq)

Op de pagina *Importeren* kun je je bunq-transacties direct ophalen. Daarvoor zet je eenmalig een klein gratis programma online (de Worker, zie `worker/README.md`) en maak je in de bunq-app een API-sleutel. Je sleutels blijven in je browser; de Worker bewaart niets. Lumika leest alleen mee. De opgehaalde transacties komen in de controlelijst; er wordt niets geboekt voordat jij dat bevestigt.

## Gebruiken

Zet `dist/index.html` (na `npm run build`) online op een gewone statische host. In deze repository gebeurt dat automatisch op GitHub Pages bij elke push naar `main` die de tests doorstaat (zet Pages bij *Settings, Pages* op *GitHub Actions*). De pagina moet via https of `localhost` draaien, anders werkt versleuteling niet. Bij het starten kies je waar je gegevens staan: in je eigen Google Drive (versleuteld, werkt op pc en telefoon), in een versleuteld bestand op je computer (Chrome en Edge), of je kijkt eerst rond met voorbeeldgegevens (er wordt dan niets bewaard). De kluis opent met een wachtwoord; bij het maken krijg je één keer een herstelcode. Er zijn geen accounts en geen server van Lumika. Voor Google Drive heeft elke eigenaar van een kopie van de app een eigen Google-client-ID nodig (`GOOGLE_CLIENT_ID` in `src/js/constants.js`), met het adres van de pagina bij *Authorized JavaScript origins* en het bereik `drive.appdata`. Het client-ID in deze repository hoort bij de pagina van de eigenaar en werkt alleen op diens adres.

## Ontwikkelen

Vereist Node 22 of nieuwer.

```bash
npm install
npm run verify      # lint, syntaxcontrole, unit-tests, build, syntaxcontrole van de build, browsertests
npm run build       # schrijft dist/index.html en dist/lumika.artifact.html
npm test            # alleen unit-tests
```

Mappen:

- `src/js` de code, per laag gescheiden (zie [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md))
- `src/styles` de opmaak, `src/index.html` het sjabloon
- `scripts` bouwen en syntaxcontrole
- `tests/unit` unit-tests, `tests/e2e` browsertests tegen het gebouwde bestand
- `docs` architectuur en belastingregels met bronnen

## Versies

De appversie staat op één plek: `version` in `package.json` (wordt bij het bouwen in de app gezet). Een bugfix of verbetering is een tussenversie (1.0 → 1.1), een nieuwe functie een hoofdversie (1 → 2.0). De opslagindeling heeft een eigen nummer (`schemaVersion`) en wijzigt alleen als opgeslagen gegevens van vorm veranderen. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md).

## Licentie

MIT, zie [LICENSE](LICENSE). Je mag Lumika kopiëren, aanpassen en voor eigen gebruik draaien. Wijzigingen in deze repository kan alleen de eigenaar doorvoeren; anderen kunnen een voorstel (pull request) doen.
