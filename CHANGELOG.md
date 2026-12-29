# Wijzigingen

## 10.0.0 (2026-12-29)

Nieuwe functie: de **assistent**. Een klein AI-model dat op je eigen apparaat draait (in de browser, met WebGPU), zonder abonnement of sleutel. Geen schemawijziging.

### Nieuw

- **Pagina Assistent** (sterretje rechtsboven; op een telefoon onder Meer). Standaard uit. Pas na je klik wordt er iets geladen. Je kiest een model (Klein of Beter, beide Qwen2.5 van 4 bit), krijgt eerst te zien wat er gedownload wordt en waarvandaan, en bevestigt. Het model blijft in je browser bewaard; "Verwijder het model van dit apparaat" haalt het weg.
- **Voorstellen**: de assistent kijkt naar uitgaven met de soort Overig (stelt een soort voor; het btw-tarief blijft zoals het is) en naar betalingen van de bank zonder boeking (stelt soort en btw-tarief voor voor een nieuwe uitgave). Je ziet per regel een keuzelijst met de voorgestelde soort, past die aan waar nodig, vinkt aan wat je wilt en bevestigt. Er verandert niets zonder die bevestiging. Wat intussen veranderd is (een soort die je zelf hebt gezet, een betaling die al gekoppeld is) wordt overgeslagen en nooit overschreven. Een betaling wordt geboekt met precies het bankbedrag en gekoppeld.
- **Vragenvak**: een vraag over je cijfers. Lumika rekent de cijfers zelf uit (dezelfde berekeningen als het dashboard en de rapporten: omzet, kosten, winst, btw per kwartaal, kosten per soort, openstaande facturen en uitgaven) en geeft ze mee. Het model verwoordt alleen. Onder het antwoord staan de cijfers die Lumika meegaf, zodat je kunt controleren.
- Wat het model te zien krijgt: alleen leverancier of tegenpartij, omschrijving en bedrag van een regel, met rekeningnummers, e-mailadressen, links en lange cijferreeksen eruit gehaald. Het antwoord van het model wordt streng gecontroleerd: een soort die niet in de lijst staat of een onbekend btw-tarief wordt weggelaten, niet gerepareerd. Het model wordt met een schema aan de toegestane soorten gebonden.

### Beveiliging

- Het model en zijn bibliotheek (WebLLM, vaste versie) zitten als eigen bestand bij Lumika (`ai/engine.js`) en worden alleen geladen als je de assistent aanzet. Er wordt geen script van een andere site geladen.
- De engine draait in de pagina zelf en niet in een worker, zodat de beveiligingsregels (CSP) van de pagina ook daarvoor gelden. Nieuw in die regels: `'self'` en `'wasm-unsafe-eval'` voor scripts, en voor verbindingen `huggingface.co`, `*.huggingface.co`, `*.hf.co` en `raw.githubusercontent.com`: daar komen de modelbestanden en de bijbehorende programmacode vandaan (alleen downloaden). Blokkeert de beveiliging toch een verbinding, dan toont de assistent de naam van de site en de regel, zodat die goed gezet kan worden.
- Alleen op een apparaat met WebGPU en een grafische chip. Anders meldt de pagina dat. In de demo (het Claude-artifact) werkt de assistent niet, omdat het enginebestand daar niet bij zit.

### Niet getest

- Het echte model is niet in de testomgeving gedraaid (geen grafische chip, geen toegang tot de modelsites). De tests gebruiken een nagemaakte engine met dezelfde functies, en laden het echte enginebestand alleen om te zien dat het onder de beveiligingsregels laadt en meldt wat het apparaat kan. De eerste echte test is die op een computer met Chrome of Edge.

## 9.1.2 (2026-12-26)

Kleine verbetering van het Moneybird-ophaalformulier. Geen schemawijziging.

### Opgelost

- **Het formulier sprong terug naar de standaardwaarden** (begindatum 1 januari vorig jaar, alle vinkjes aan, alle rekeningen aan) zodra je op "Haal op uit Moneybird" klikte. Er werd wel met je keuze opgehaald, maar het scherm liet het niet zien. Het formulier onthoudt nu de gekozen administratie, begindatum, onderdelen en bankrekeningen, tijdens het ophalen en ook na een mislukte poging. Na "Vergeet token" of "Opnieuw beginnen" staan de standaardwaarden er weer.

## 9.1.1 (2026-12-23)

Verbetering van de Moneybird-import, na de eerste echte keer (daarbij werden veel inkoopfacturen en bonnen overgeslagen). Bij de status "opgeslagen" zegt Moneybird niet of er is betaald, en daar sloeg Lumika documenten om over. Geen schemawijziging.

### Veranderd

- **Documenten met de status "opgeslagen" worden niet meer overgeslagen.** Lumika kijkt naar de betalingen: de betalingen op het document zelf en de banktransacties die ernaar verwijzen (elke betaling telt één keer). Is er in totaal minstens het totaalbedrag betaald, dan staat het document als **betaald**, op de laatste betaaldatum. Is er niets of te weinig betaald, dan staat het als **nog niet betaald** (bij deels betaald met een aandachtspunt, net als bij een onleesbaar betaalbedrag). Dit geldt voor inkoopfacturen en bonnen op dezelfde manier. Voorheen werd een opgeslagen bon altijd als betaald op de datum van de bon overgenomen; dat is dus veranderd.
- Een betaling van vóór de begindatum of vanaf een niet gekozen rekening ziet Lumika alleen als die aan het document zelf hangt. Anders staat het document als nog niet betaald; koppel het later aan een bankregel. De controlelijst zegt dit en telt hoeveel documenten het betreft.
- **Overgeslagen: per groep staan nu de redenen met aantallen** direct zichtbaar (bijvoorbeeld "12 × creditfactuur"), zonder namen. De regels zelf staan achter "Toon de regels".
- **Nieuw: "Wat Moneybird meestuurde"** in de controlelijst: per groep het aantal documenten, de statussen en hoeveel een betaling hadden (alleen aantallen). Zo is te zien wat er in de echte gegevens zit.
- Een onbekende status noemt nu de status in de reden.

## 9.1.0 (2026-12-22)

Nieuw: **Moneybird laden zonder Cloudflare.** Weigert je browser een rechtstreekse verbinding met Moneybird, dan kun je nu een klein **Google-script** gebruiken dat in je eigen Google-account draait, in plaats van een Cloudflare-Worker. Geen schemawijziging (schema blijft 10).

### Nieuw

- **Doorgeefscript voor Google Apps Script** (`worker/apps-script/Code.gs`). Het doet alleen leesaanroepen (GET) naar dezelfde vaste lijst van Moneybird-onderdelen als de Worker, bewaart en logt niets en gebruikt je token alleen voor die ene aanroep. Ieder gebruiker maakt zijn eigen script in zijn eigen Google-account; er is geen gedeelde dienst.
- **Lumika herkent het adres zelf.** Het veld heet nu *Adres van je Google-script of Worker*. Een adres dat eindigt op `/exec` wordt als Google-script gebruikt, een gewoon Worker-adres als Worker. Een `/dev`-adres of een ander Google-adres wordt geweigerd met uitleg.
- **Eenvoudige aanvraag voor Google.** Lumika stuurt tekst in de inhoud van de aanvraag, zonder koppen en zonder cookies, omdat een Google-script geen voorafgaande controle (preflight) beantwoordt. Het token staat dus nooit in het adres.
- **Duidelijke meldingen:** geen verbinding met het script, of een antwoord dat niet van het script komt (bijvoorbeeld omdat het niet voor *Iedereen* is uitgerold of de code niet de nieuwste is).
- Stap voor stap uitleg in `worker/README.md`. De beveiligingslijst in de pagina laat nu ook `script.google.com` en `script.googleusercontent.com` toe.

### Nog niet gecontroleerd

- Getest met een nagebouwd Google-script en een nagebouwde Moneybird, niet met het echte Google of het echte Moneybird. Of een browser het antwoord van een uitgerold script leest (zoals verwacht, na de doorverwijzing van Google) en of de Moneybird-aanroepen werken zoals gedocumenteerd, blijkt bij de eerste echte keer.

## 9.0.1 (2026-12-21)

Verbetering: **Importeren heeft nu een eigen plek in het hoofdmenu.** Het stond onder *Bank*, maar daar horen Moneybird, Shopify-orders en bankbestanden niet samen. Het menu-item staat nu direct rechts van *Bank*. Op de telefoon stond het al apart onder *Meer*. De pagina zelf en de koppelingen vanaf Verkopen en Bank zijn niet veranderd. Geen schemawijziging.

## 9.0.0 (2026-12-20)

Nieuw: **je boekhouding uit Moneybird laden** op de pagina Importeren: contacten, verkoopfacturen, inkoopfacturen en bonnen (als uitgaven) en banktransacties. Geen schemawijziging (schema blijft 10): je kunt terug naar 8.4.

### Nieuw

- **Verbinden met een persoonlijk Moneybird-token.** Het token blijft in het geheugen van de pagina, gaat alleen naar Moneybird, komt nergens in de gegevens, een back-up, een export of een melding, en is na het ophalen meteen vergeten. Lumika leest alleen (alleen GET-aanroepen). Je kiest de administratie, de begindatum, de onderdelen en de bankrekeningen in euro.
- **Eerst een controlelijst, dan pas boeken.** Je ziet de aantallen en bedragen, de boekingen met een aandachtspunt (bijvoorbeeld een btw-verschil van een cent) en alles wat is overgeslagen met de reden. Daarna bevestig je.
- **Verkoopfacturen** worden echte Lumika-facturen: factuurnummer, kenmerk, factuurdatum, vervaldatum, regels (met aantal, prijs en korting zoals Moneybird ze rekende), klant zoals afgedrukt, betaaldatum en de datum van versturen. Open, verlopen en betaalde facturen kloppen met Moneybird.
- **Inkoopfacturen en bonnen** worden uitgaven (totaal incl. btw, één btw-tarief, betaald of openstaand). Alle kosten staan onder *Overig* en 100% zakelijk; dat pas je per uitgave aan. Foto's en PDF's van bonnen worden niet overgenomen.
- **Banktransacties** worden bankregels. Een regel die in Moneybird bij een factuur hoort, wordt in Lumika meteen aan die boeking gekoppeld, voor zover de regels van Lumika dat toestaan (een boeking hoort bij één bankregel). Rekeningnummers worden nooit bewaard.
- **Contacten**: nieuwe contacten worden toegevoegd, bestaande (op naam) alleen aangevuld waar iets leeg was. Het type (klant, leverancier, beide) volgt uit het gebruik op de facturen.
- **Niets dubbel.** Alles krijgt de Moneybird-sleutel (`moneybird:si:`, `:pi:`, `:rc:`, `:fm:`). Opnieuw laden slaat wat er al is over; een factuurnummer dat al in Lumika staat wordt niet nog eens geboekt.
- **Overgeslagen, nooit gegokt:** creditfacturen, facturen met meerdere btw-tarieven, een btw-tarief dat Lumika niet kent, verlegde btw, een andere valuta dan euro, oninbaar afgeboekte facturen, nog niet verwerkte inkoopdocumenten en concepten.
- **Rustig aan:** Lumika houdt zich aan de grens van Moneybird (150 aanvragen per 5 minuten), wacht zelf als dat nodig is en probeert het na een "te veel aanvragen" opnieuw. Fouten zijn in gewoon Nederlands: onjuist token, ontbrekende rechten, geen verbinding.
- **Worker als reserve.** Of een browser Moneybird rechtstreeks mag aanroepen (CORS) staat niet in de documentatie. Weigert je browser het, vul dan het adres van je eigen Lumika-Worker in; die geeft nu ook een paar leesaanroepen voor Moneybird door (`/moneybird/...`, alleen GET, vaste lijst van onderdelen, token alleen in de aanroep).

### Nog niet gecontroleerd

Deze versie is getest met een nagebouwd Moneybird (verzonnen gegevens), niet met het echte Moneybird. Controleer na het eerste laden: de aantallen, het totaal van de verkopen en de kosten met Moneybird, en een paar facturen en bankregels. Zie `docs/ARCHITECTURE.md` voor de aannames over de velden van Moneybird.

### Technisch

- `bank/moneybird.js` (aanroepen, paginering, snelheidsgrens, foutmeldingen), `domain/moneybird/map.js` (omzetting naar een plan, zuivere functies), `domain/moneybird/apply.js` (boeken, koppelen), `ui/moneybird.js` en `views/moneybird.js` (scherm). `worker/src/index.js` heeft een extra route; de beveiligingsregel (CSP) laat nu ook `https://moneybird.com` toe.
- **Tests:** nagebouwde Moneybird in `tests/helpers/mock-moneybird.js`; nieuwe unit-tests voor bedragen en dagen, de aanroepen (token, snelheid, splitsen van een volle maand, Worker) en de omzetting en het boeken (schemacontrole, niets dubbel); een browsertest van de hele stroom.

## 8.4.0 (2026-12-16)

Nieuw: **Instellingen als menu met pagina's, en standaardteksten die je zelf invult**, naar het voorbeeld van Moneybird. Schema 10: zie hieronder.

### Nieuw

- **Menu aan de linkerkant** (op een telefoon een rij knoppen bovenaan): Bedrijf, Facturen (Nummering en betaaltermijn, Teksten op de factuur, E-mail met factuur, Logo), Boekhouding en Gegevens en opslag. Elke pagina heeft een eigen Opslaan, dus het bewaren van de ene pagina raakt de andere niet. Het adres van een pagina is bijvoorbeeld `#instellingen/teksten`.
- **Betaaltekst onderaan de factuur** met invulvelden: `{nummer}`, `{kenmerk}`, `{klant}`, `{bedrijf}`, `{bedrag}`, `{factuurdatum}`, `{vervaldatum}`, `{iban}` en `{betalingskenmerk}`. Een klik op een veld zet het op de plek van je cursor. Een onbekend veld wordt bij het opslaan geweigerd, met de lijst van velden die wel kunnen. Laat je de standaardtekst staan, dan blijft Lumika hem zelf aanpassen (bijvoorbeeld zonder IBAN); *Standaardtekst terugzetten* haalt hem terug. Een betaalde factuur zegt altijd dat hij betaald is.
- **Voorbeeld** onder de teksten: zo ziet de tekst eruit bij je laatste factuur.
- **Tekst bij de KOR** en **tekst bij 0% btw** (bijvoorbeeld *Btw verlegd*, alleen zonder KOR en alleen op facturen met 0% of vrijgesteld). Leeg betekent: de tekst van Lumika bij de KOR en niets bij 0%. De *extra tekst onderaan elke factuur* staat nu op dezelfde pagina.
- **E-mail met factuur**: onderwerp en tekst van de mail met dezelfde invulvelden, plus `{betaaltekst}` (de betaaltekst van de factuur). In het mailvenster kun je het per factuur nog aanpassen.
- **Nummering**: de opmaak van het factuurnummer (`{jaar}-{nr}` is de standaard; bijvoorbeeld `F{nr}` of `{nr}/{jaar}`), het aantal cijfers van het volgnummer, en een eerstvolgend nummer voor als je van een ander programma overstapt (geldt alleen in het jaar waarin je het invult). Bovenaan staat welk nummer de volgende factuur krijgt. De betaaltermijn staat op dezelfde pagina.
- De nummering werkt overal waar Lumika zelf nummers geeft: factuurformulier, verkopen, terugkerende boekingen en het importeren van bestellingen.

### Schema 10

Het bedrijf heeft optionele velden voor de teksten (`payText`, `mailSubject`, `mailBody`, `korText`, `zeroText`) en de nummering (`numberFormat`, `numberDigits`, `numberStart`, `numberStartYear`). Zonder die velden werkt alles zoals in 8.3, dus je bestaande gegevens veranderen niet. Het schema is wel omhoog gegaan, zodat een oudere versie deze gegevens weigert in plaats van de nieuwe velden te laten vallen. **Maak een back-up voordat je 8.4 opent**: terug naar 8.3 kan daarna alleen met die back-up.

### Technisch

- `domain/templates.js` (invulvelden, standaardteksten), `domain/numbering.js` (opmaak met `{jaar}` en `{nr}`, `nextInvoiceNumber`), `ui/settings.js` (opslaan per pagina, knoppen voor invulvelden), `views/settings.js` herschreven. `paymentText`, `defaultMail` en `invoiceModel` kijken naar de teksten van het bedrijf.
- **Tests:** 23 nieuwe unit-tests (513 in totaal) en 45 nieuwe browsercontroles (490 in totaal): menu, opslaan per pagina, nummering met eigen opmaak en startnummer, eigen betaaltekst op scherm en in de PDF, KOR- en 0%-tekst, mail met eigen tekst, telefoonbreedte.

## 8.3.0 (2026-12-15)

Nieuw: **het overzicht van je verkopen en facturen met selectievakjes**, naar het voorbeeld van Moneybird. Geen schemawijziging: je kunt gewoon terug naar 8.2.

### Nieuw

- **Overzicht**: kolommen Nr. (een link naar de factuur), Kenmerk, Datum, Klant, bedragen en Status. De status heet nu *Openstaand*, *Verlopen* (de vervaldatum is voorbij) of *Betaald*. Onder een gemailde factuur staat *Gemaild op …*. Het filter heeft Alles, Niet betaald, Verlopen en Betaald.
- **Selectievakje bij elke verkoop** en een vakje bovenaan om alles te kiezen. Zodra je iets aanvinkt verschijnt een balk met het aantal, het totaalbedrag en de acties. De balk verandert zonder dat de pagina opnieuw wordt getekend, dus je blijft waar je was.
- **Markeer als betaald**: alles wat je koos en nog openstond wordt betaald op vandaag. Een eerdere betaaldatum blijft staan.
- **Mailen**: de facturen komen een voor een in het mailvenster (*1 van 3*). Je ziet en wijzigt elk bericht voordat je op Versturen klikt, kunt een factuur overslaan of stoppen. Er wordt niets verstuurd zonder jouw klik. Na elke verzonden mail bewaart Lumika de verzenddatum.
- **PDF downloaden**: een PDF met alle gekozen facturen achter elkaar, elke op een eigen pagina met eigen paginanummers. Bij één factuur is het gewoon die factuur.
- **Exporteren (CSV)**: de gekozen verkopen met nummer, kenmerk, datums, klant, bedrag excl. en incl. btw, status, betaaldatum en verzenddatum.
- **Verwijderen**: eerst een vraag met het aantal; ook de koppeling met een bankregel wordt losgemaakt. Is een factuur al gemaild, dan zegt de vraag dat erbij.
- Een verkoop die geen factuur van Lumika is (bijvoorbeeld een webshopbestelling) kun je wel als betaald markeren, exporteren en verwijderen; mailen en PDF gelden alleen voor facturen en de balk zegt voor hoeveel.
- De knop **+ Factuur toevoegen** staat bovenaan; het snelle formulier voor een verkoop zonder factuur staat onder het overzicht (knop *Snel een verkoop boeken* springt ernaartoe).

### Technisch

- `domain/sales-list.js` (status, markeer als betaald, CSV), `ui/sales-actions.js`, `ui/remove.js` (verwijderen uit `actions.js` gehaald zodat meerdere plekken het gebruiken), `invoicesPdf` in `pdf/invoice.js` (meerdere facturen in een document, het logo wordt maar een keer ingesloten) en een wachtrij in het mailvenster (`openMail`).
- **Tests:** 8 nieuwe unit-tests (490 in totaal) en 46 nieuwe browsercontroles (445 in totaal): selecteren en filteren, CSV, gecombineerde PDF, betaald, verwijderen met vraag, mailen een voor een met en zonder overslaan, telefoonbreedte.

### Bewust nog niet

- Het instellingenmenu met standaardteksten, nummering en betaaltermijn (8.4).
- Losse PDF-bestanden per factuur in een keer (op een telefoon is een gecombineerd bestand handiger).

## 8.2.0 (2026-12-14)

Nieuw: **de factuur in een nieuwe opmaak**, naar het voorbeeld dat je me liet zien. Schema 9: zie hieronder.

### Nieuw

- **Nieuwe indeling** (scherm en PDF zijn precies gelijk): je logo linksboven, je bedrijfsgegevens rechtsboven (naam, adres, e-mail, telefoon, KVK, btw-nummer en bank), de klant links op de plek van het venster van een envelop, daaronder *Factuur 2026-0026* groot met rechts de factuurdatum en vervaldatum. De regels hebben een aantal (*2 x*), omschrijving, bedrag, totaal en btw-percentage; daaronder staan het subtotaal, de btw en het totaal, en onderaan de betaaltekst onder een streep.
- **Kenmerk**: een eigen verwijzing per factuur, bijvoorbeeld een ordernummer (mag leeg).
- **Datum per regel**: onder de omschrijving staat *Datum: 9 december 2026*, handig als je op één factuur diensten van verschillende dagen zet (mag leeg).
- **Betalingskenmerk**: Lumika maakt uit het factuurnummer een gestructureerd betalingskenmerk (*RF35 2026 0026*, volgens ISO 11649, met controlegetal) en zet het in de betaaltekst. De bank van je klant kan het controleren.
- **Betaaltekst** is nu: *Wij verzoeken u vriendelijk het bovenstaande bedrag van € … vóór … te voldoen op onze bankrekening … onder vermelding van de omschrijving RF…. Voor vragen kunt u contact opnemen per e-mail.* In de mail die Lumika maakt staat dezelfde zin zonder het bedrag nog eens.
- **Logo** (Instellingen → *Logo op je facturen*): kies een JPEG of PNG, Lumika maakt het zelf klein (maximaal 600 × 240 pixels, een JPEG van ruim onder 250 kB) en zet het op scherm en PDF. Je kunt het weer verwijderen.
- **Telefoonnummer** bij Instellingen, op de factuur onder je e-mailadres.
- De **leverdatum** staat alleen nog op de factuur als hij anders is dan de factuurdatum (dat is wat de Belastingdienst vraagt).
- De paginanummer-regel onderaan staat alleen nog bij facturen van meer dan één pagina.

### Schema 9

Een factuur kan een `ref` hebben en een regel een `date`; het bedrijf heeft een `phone` en een `logo`. Alles is optioneel, dus je bestaande gegevens veranderen niet. Het schema is wel omhoog gegaan, zodat een oudere versie van Lumika deze gegevens weigert in plaats van de nieuwe velden bij het opslaan te laten vallen. **Maak een back-up voordat je 8.2 opent**: terug naar 8.1 kan daarna alleen met die back-up.

### Technisch

- `domain/reference.js` (betalingskenmerk met controlegetal, getest tegen het voorbeeld uit de norm), de PDF-schrijver kan nu JPEG-afbeeldingen insluiten (`addImage`, `jpegInfo`) en `core/image.js` heeft `shrinkLogo`.
- Het logo is een JPEG als data-URL in de gegevens (het schema weigert iets anders of iets groter dan 250.000 tekens).
- **Tests:** 20 nieuwe unit-tests (482 in totaal) en 12 nieuwe e2e-controles (kenmerk, datum per regel, logo kiezen, op factuur en in PDF, geen afbeelding gekozen, telefoonnummer).

### Bewust nog niet

- De lijst met facturen met selectievakjes en acties voor meerdere facturen tegelijk (8.3) en het instellingenmenu met standaardteksten, nummering en betaaltermijn (8.4).
- De zijbalk met activiteiten en notities bij een factuur, en een eigen tekst onderaan met invulvelden (komt in 8.4).

## 8.1.0 (2026-12-13)

Nieuw: **een factuur mailen vanuit Lumika**, met je eigen Gmail. Geen schemawijziging: een factuur had al een plek voor de verzenddatum.

### Nieuw

- **Mailen** op de factuur: een venster met het e-mailadres van je klant, een onderwerp en een bericht. Alles is voorgevuld (aanhef, factuurnummer, bedrag, betaalverzoek) en alles kun je aanpassen. De factuur gaat als PDF in de bijlage mee.
- De mail wordt verstuurd **vanaf je eigen Gmail-adres** en staat daarna ook in je map *Verzonden*. Een kopie of een antwoord leest Lumika niet.
- **Toestemming**: de eerste keer vraagt Google of Lumika mag mailen. Die toestemming is *alleen versturen* (`gmail.send`): Lumika kan je mailbox niet lezen, doorzoeken of iets verwijderen. Hij staat los van de toestemming voor je kluis en wordt alleen gevraagd als je echt gaat mailen. Het token blijft alleen in het geheugen en verdwijnt als je de kluis vergrendelt of de pagina sluit.
- Na het versturen krijgt de factuur een **verzenddatum**: *Gemaild op …* bij de factuur. Alleen als Gmail het bericht echt heeft aangenomen. Bij een fout blijft het venster open met een duidelijke melding en staat de factuur niet als verstuurd. Een factuur nog eens versturen kan; het venster zegt dan dat hij al is verstuurd.
- Meldingen in gewone taal voor: geen verbinding, toestemming geweigerd of verlopen, Gmail API nog niet aangezet in je Google Cloud-project, verzendlimiet bereikt.

### Let op

- Zolang je Google-app in de testmodus staat, verloopt de toestemming na 7 dagen en toont Google *Deze app is niet geverifieerd*. Kies *Geavanceerd → Doorgaan*. Mailen werkt alleen voor testgebruikers die je zelf bij Google hebt toegevoegd.
- De Gmail API moet aanstaan in je Google Cloud-project en `gmail.send` moet bij de gegevenstoegang staan.
- Ik kon dit niet met je echte Google testen, alleen met een nagebootste Google en Gmail. De eerste mail naar jezelf is dus de echte test.

### Technisch

- `mail/mime.js` bouwt het bericht (MIME met tekst en PDF in base64, onderwerp met accenten als gecodeerd woord, regeleinden in kopregels worden weggehaald, één e-mailadres), `mail/gmail.js` verstuurt het via `users.messages.send` en vertaalt de antwoorden, `domain/mail.js` maakt de standaardtekst, `ui/mail.js` is het venster.
- `vault/google-auth.js` heeft nu twee losse tokens (kluis en mail) en controleert of de toestemming echt is gegeven, ook als iemand in het scherm van Google een vinkje uitzet.
- De beveiligingsregel (CSP) laat nu ook `gmail.googleapis.com` toe.
- Het tekstvak kreeg dezelfde opmaak als de andere invoervelden.
- **Tests:** 21 nieuwe unit-tests (463 in totaal): berichtopbouw met binaire bijlage, accenten, pogingen om een kopregel of ander bericht in te voegen, alle antwoorden van Gmail, standaardtekst. 31 nieuwe e2e-controles tegen een nagebootste Google en Gmail (adres weigeren, toestemming eenmalig, PDF-bijlage, verzenddatum, fouten, geweigerde toestemming, telefoon).

### Bewust nog niet

- Offertes, creditnota's als aparte soort, meerdere btw-tarieven op één factuur en een logo.
- Een kopie van de mail naar jezelf (Gmail bewaart hem al in *Verzonden*) en betalingsherinneringen.

## 8.0.0 (2026-12-13)

Nieuw: **facturen**. Een factuur is een gewone verkoop met regels, dus je omzet, btw en balans kloppen zonder dat er iets dubbel telt. Schema 8: zie hieronder.

### Nieuw

- **Nieuwe factuur** (menu *Facturen*; op je telefoon via de plusknop): klant met adres en e-mailadres, regels met omschrijving, aantal (ook 1,5) en prijs, btw-tarief, factuurdatum, leverdatum, een opmerking en *Al betaald*. Het totaal staat meteen onder het formulier. Een bekende klant vult zijn adres vanzelf in en het adres wordt bij *Contacten* bewaard.
- **De factuur zelf**: je ziet hem zoals hij op papier komt, met **PDF opslaan**, **Delen** (deelmenu van je telefoon, bijvoorbeeld om hem zelf te mailen of appen), **Afdrukken**, *Wijzig* en *Markeer als betaald*. De PDF is een los bestand van een paar kilobytes, zonder dat er iets naar een server gaat.
- **Wat erop staat** volgens de eisen van de Belastingdienst: je naam en adres, btw- en KvK-nummer, de klant met adres, factuurdatum, leverdatum, doorlopend en uniek factuurnummer, omschrijving en aantal, bedrag zonder btw, tarief en btw-bedrag. Er staan ook het IBAN, de vervaldatum en het betaalverzoek. Heb je de **KOR**, dan staat er geen btw op en wel de vermelding dat je de kleineondernemersregeling toepast.
- **Waarschuwing** als er gegevens ontbreken die op een factuur horen (naam, adres, KvK, btw-nummer).
- **Instellingen**: straat, postcode en plaats, e-mailadres, IBAN en een vaste tekst onderaan elke factuur. **Contacten** hebben nu een adres.
- Factuurnummers zijn uniek: een nummer dat al bestaat wordt geweigerd. Een factuur verwijderen of wijzigen doe je via *Verkopen* of de factuur zelf.

### Schema 8

Een verkoop kan een `invoice` hebben, het bedrijf heeft een adres, e-mailadres en IBAN, een contact heeft een adres. Alles is optioneel, dus je bestaande gegevens veranderen niet. Het schema is wel omhoog gegaan, zodat een oudere versie van Lumika deze gegevens weigert in plaats van de factuurregels bij het opslaan stilletjes te laten vallen.

### Technisch

- `domain/invoice.js` (bedragen, model, controle) en `pdf/` (een eigen kleine PDF-schrijver in plaats van een bibliotheek: `writer.js`, `metrics.js`, `invoice.js`). Het scherm en de PDF tekenen uit hetzelfde model.
- Pagina's kunnen nu een onderdeel na de schuine streep hebben (`#factuur/ID`).
- **Tests:** 31 nieuwe unit-tests (442 in totaal) en 37 nieuwe e2e-controles (maken, regelfouten, PDF-download, wijzigen, nummering, KOR, telefoon, instellingen).

### Bewust nog niet

- **De factuur mailen vanuit Lumika via Gmail** (8.1): daarvoor is een Google-toestemming nodig om te mogen versturen.
- Offertes, creditnota's als aparte soort, meerdere btw-tarieven op één factuur (nu één tarief per factuur) en een eigen logo.
- Het nummer van een verwijderde nieuwste factuur komt weer vrij; stuur je een factuur al naar een klant, wijzig of verwijder hem dan liever niet.

## 7.2.0 (2026-12-12)

Verbeteringen op de rapporten en het dashboard. Geen nieuw schema, geen nieuwe gegevens: alles wordt uit je bestaande boekingen berekend.

### Nieuw

- **Vergelijken met vorig jaar**: bij Maand en Kwartaal verschijnt de knop *Vergelijk met [vorig jaar]* zodra er boekingen in vorig jaar staan. Bij de winst- en verliesrekening komen er regels onder met omzet, kosten en resultaat van dezelfde periodes vorig jaar; bij de balans de liquide middelen en het eigen vermogen aan het einde van die periodes. De weergave per jaar toont al drie jaar naast elkaar, daar is de knop niet nodig. De regels zitten ook in de CSV en de afdruk.
- **Balans ingedeeld in vaste en vlottende activa**: *Vlottende activa* (liquide middelen, debiteuren, te vorderen btw, overige vorderingen) heeft een eigen subtotaal en klapt in en uit. *Vaste activa* staat apart, en alleen als je in de beginbalans een bedrag hebt ingevuld. Activa blijven gelijk aan passiva.
- **Balanstegel op het dashboard** (groep *Nu*): liquide middelen, wat je nog te ontvangen en te betalen hebt, btw en eigen vermogen, per vandaag. De tegel verschijnt zodra je een beginbalans hebt ingevuld en je kunt hem net als andere tegels uitzetten. Het eigen vermogen is daarom uit de Resultaattegel verhuisd.

### Verbeterd

- Ingeklapte groepen in de rapporten verbergen nu ook alles daaronder. Daarvoor kon een tweede niveau (zoals *Vermogen bij de start* onder *Eigen vermogen*) weer verschijnen als je de bovenste groep dichtklapte.
- In de CSV zijn regels op twee niveaus (zoals *Liquide middelen* onder *Vlottende activa*) ingesprongen per niveau.

### Technisch

- `domain/reports.js`: `rowDepths` (nesting van rapportregels, gebruikt door de tabel en de CSV).
- **Tests:** 2 nieuwe unit-tests (411 in totaal) en 18 nieuwe e2e-controles (vergelijking, geneste groepen, balanstegel).

### Nog open

- Afschrijving van vaste activa en aflossing van leningen blijven zoals je ze invult in de beginbalans; dat vraagt eerst een controle van de fiscale regels.

## 7.1.0 (2026-12-11)

Verbeteringen op de rapporten van 7.0. Geen nieuw schema: de nieuwe velden zijn optioneel en oudere gegevens blijven ongewijzigd.

### Nieuw

- **Rapporten exporteren en afdrukken**: onder de winst- en verliesrekening en de balans staan de knoppen *Exporteer als CSV* (precies de tabel die je ziet, met de gekozen periodes, kostensoorten ingesprongen) en *Afdrukken* (alleen het rapport, alle periodes naast elkaar, zwart op wit).
- **Btw-betaling vanuit een bankregel**: in het venster *Transactie koppelen* staat nu een tab *Btw*. Daarmee leg je een betaling aan of teruggave van de Belastingdienst vast zonder het zelf over te typen. De bankregel wordt uitgelegd als btw, het bedrag telt mee op de balans, en verwijder je de btw-betaling dan wordt de regel weer open.
- **Betaalstatus voor uitgaven**: bij een uitgave kun je *Nog niet betaald* aanvinken. Zo'n uitgave telt wel mee in je winst en btw, maar staat op de balans als **crediteur** (uitgaven nog te betalen) en niet als geld dat al van je bank is. Met één klik markeer je hem als betaald, of koppel je de bankbetaling eraan: dan geldt de datum van de bankregel als betaaldatum. Een uitgave zonder status blijft betaald op haar eigen datum, zoals altijd. Een crediteur die al openstond op je beginbalansdatum telt Lumika zelf mee, net als debiteuren.

### Technisch

- `domain/reports.js`: `reportRows` (tabel als CSV-rijen) en `expensePaidOn`; `balanceAt` geeft nu ook `liabilities.payables` en de balans blijft altijd sluiten (tests met open uitgaven, een crediteur op de beginbalansdatum, deels privé-uitgaven).
- `domain/bank-lines.js`: `markVat`, `vatPaymentOf`, `releaseVatLine`. Een btw-betaling bewaart optioneel `lineId`; uitgaven bewaren `status: 'open'` of `paidDate` alleen als ze afwijken.
- **Tests:** 14 nieuwe unit-tests (409 in totaal) en 16 nieuwe e2e-controles (CSV-download, btw vanuit de bank, crediteuren).

### Bewust nog niet

- Afschrijving van vaste activa en aflossing van leningen: dat vraagt eerst een controle van de fiscale regels (afschrijvingstermijnen, restwaarde, kleinschaligheidsinvesteringsaftrek), zodat er geen cijfers worden geraden.

## 7.0.0 (2026-12-05)

Nieuw: **winst- en verliesrekening en balans**, in elke variant van Lumika, en een **overzichtelijker dashboard**.

### Nieuw

- **Rapporten** (nieuw menu *Rapporten*; op de telefoon onder *Meer*):
  - **Winst en verlies**: omzet, kosten per soort en resultaat, alle bedragen exclusief btw. Kies maand, kwartaal of jaar; bij maand en kwartaal staat er een totaalkolom bij. Kosten klap je in en uit. Kosten van modules (zoals transactiekosten van een webshop) tellen automatisch mee.
  - **Balans**: activa (liquide middelen, debiteuren, te vorderen btw, vaste activa, overige vorderingen) en passiva (eigen vermogen, te betalen btw, leningen en schulden) aan het einde van elke periode. Het eigen vermogen klapt open in vermogen bij de start, resultaat, privé-stortingen en privé-opnamen. Is je beginbalans nog leeg, dan zegt de pagina dat en rekent hij vanaf je eerste boeking. Een **bankcontrole** zet je banksaldo volgens je boekingen naast je beginsaldo plus de geïmporteerde bankregels.
  - **Beginbalans en btw**: de gegevens die niet uit je boekingen komen. Vul de startdatum in met je banksaldo, vaste activa, overige vorderingen, btw en schulden (alles mag leeg of nul zijn en later aangevuld), en leg je btw-betalingen aan de Belastingdienst vast. Openstaande facturen van vóór de startdatum tellen vanzelf als debiteuren.
- **Telefoon**: een rapport toont één periode tegelijk als lijst, met een rij knoppen om de periode te kiezen. Op een breed scherm staan alle periodes naast elkaar.
- **Dashboard in groepen**: *Nu* (kerncijfers, aandachtspunten, resultaat), *Geld en belasting*, *Bank en bonnen*, *Details* (standaard dicht) en *Modules*. Elke groep klap je open en dicht; je keuze wordt in deze browser onthouden. Nieuw is de compacte tegel *Resultaat* (resultaat dit jaar en dit kwartaal, eigen vermogen als je een beginbalans hebt) met links naar de rapporten. Widgets uitzetten werkt zoals voorheen.

### Technisch

- **Schema 7**: `opening` (beginbalans) en `vatPayments` (btw-betalingen); migratie vanuit elke oudere versie voegt ze leeg toe.
- `domain/reports.js`: `profitAndLoss`, `profitAndLossReport`, `periodsOf`, `balanceAt`, `bankControl`. Een hele jaar komt overeen met `calcYear` (test). De balans sluit altijd; unit-tests controleren dat in veel situaties (open en betaalde facturen, factuur open op de startdatum, kosten met privé-deel, privé-stortingen en -opnamen, btw-betaling en -teruggave, webshopkosten, KOR, creditnota).
- Bewust niet automatisch: afschrijving van vaste activa en aflossing van leningen blijven staan zoals je ze invulde; een uitgave telt als betaald op haar datum.
- **Tests:** 25 nieuwe unit-tests (394 in totaal) en 43 nieuwe e2e-controles voor de rapporten, de beginbalans, btw-betalingen, de telefoonweergave en de dashboardgroepen.

## 6.0.0 (2026-11-29)

Nieuw: **veilige opslag in de app**. Lumika bewaart je gegevens niet meer onversleuteld in de browser, maar in één versleuteld bestand op een plek die jij kiest. Zo gebruik je dezelfde boekhouding op je pc en je telefoon, en kan een ander met zijn eigen bestand en wachtwoord dezelfde app gebruiken. Er zijn geen accounts en er is geen server van Lumika; alles blijft gratis.

### Nieuw

- **Startscherm.** Bij het openen kies je: **Google Drive** (werkt op pc en telefoon; het bestand staat in een verborgen map van je eigen Drive), **een bestand op de computer** (Chrome en Edge; bijvoorbeeld in een map die al met een cloud meebeweegt) of **voorbeeldgegevens** (een fictief bedrijf, er wordt niets bewaard).
- **Wachtwoord en herstelcode.** De kluis opent met een wachtwoord van minstens 12 tekens. Bij het maken krijg je één keer een herstelcode van 52 tekens; zonder wachtwoord én herstelcode zijn de gegevens voorgoed weg. In Instellingen wijzig je het wachtwoord en maak je een nieuwe herstelcode.
- **Vanzelf opslaan.** Wijzigingen gaan na anderhalve seconde naar de kluis. Een chip in de bovenbalk toont *Opgeslagen*, *Opslaan…*, *Offline*, *Inloggen nodig*, *Gewijzigd elders* of *Niet opgeslagen*. Gaat opslaan mis, dan blijven je wijzigingen in de pagina staan en zie je een melding met wat je kunt doen. Sluiten met niet-opgeslagen wijzigingen geeft een waarschuwing.
- **Twee apparaten.** Een apparaat dat niet eerst de nieuwste versie laadde, kan niets overschrijven: je krijgt een melding, kunt je wijzigingen als back-up bewaren en de andere versie laden. Echt samenvoegen komt in 6.1.
- **Vergrendelen**, met de knop in de bovenbalk en automatisch na 5, 15 (standaard), 30 of 60 minuten of nooit. Vergrendelen wist de sleutels uit het geheugen.
- **Bestaande gegevens overzetten.** Staan er nog onversleutelde gegevens in de browser, dan biedt het startscherm aan ze over te zetten. Je krijgt eerst een back-upbestand, de kluis wordt teruggelezen en gecontroleerd, en de kopie in de browser wordt pas gewist nadat je de herstelcode hebt opgeschreven. *Voorlopig zo doorgaan* laat alles zoals het was.
- **Lettertypen in het bestand zelf.** Er gaat geen aanvraag meer naar Google Fonts; de pagina werkt ook offline.
- **Beveiligingsbeleid (Content-Security-Policy)** in de losse pagina: de browser laat alleen verbindingen toe met Google (inloggen en je eigen Drive) en met je eigen bunq-Worker op `workers.dev`, en voert alleen het eigen script uit. Heb je je bunq-Worker op een eigen domein, pas dan het beleid aan in `scripts/build.mjs`.
- Een foto bij een bon staat nog in de browser waarin hij is gemaakt. Op een ander apparaat staat bij zo'n bon *Foto staat op een ander apparaat*. Foto's in de kluis komen in 6.1.

### Technisch

- **Schema 6**: elke boeking, bankregel, contact, terugkerende boeking, importregel en bon kan `updatedAt` hebben, en `deleted` bewaart wat verwijderd is (tot een jaar). Een centrale bijhouder (`store/changes.js`) zet de tijdstempels bij elke `store.save()`, zodat de rest van de app ongewijzigd bleef. Migratie van 5 voegt alleen `deleted: []` toe. De tijdstempels zijn de voorbereiding op samenvoegen in 6.1.
- **Kluisformaat** `lumika-vault` v1 (`src/js/vault/`): AES-256-GCM met een willekeurige gegevenssleutel; die sleutel is twee keer ingepakt, met een sleutel uit het wachtwoord (PBKDF2-SHA256, 600.000 rondes) en met de herstelcode. De kop (formaat, kluis-id, sleutelafleiding, revisie) is als aanvullende authenticatiegegevens aan de versleutelde inhoud gebonden. Een revisienummer laat een teruggezet oud bestand opvallen.
- **Opslagplaatsen** (`vault/storage/`): Google Drive (appDataFolder, scope `drive.appdata`, checksum als versie), bestand op de pc (File System Access API) en geheugen voor tests. Inloggen bij Google gaat via Google Identity Services zonder eigen server; de toegangssleutel leeft alleen in het geheugen.
- **Store-modi**: `browser` (zoals voor 6.0, alleen voor wie kiest voor *Voorlopig zo doorgaan*), `vault` en `memory` (voorbeeldgegevens). Op de achtergrond bewaart `vault/saver.js`; die laat niets los voordat het is opgeslagen.
- **Bug gevonden en opgelost tijdens het testen in de browser:** de standaardtimers van de opslaander werden als methode van een ander object aangeroepen, wat een browser weigert (`Illegal invocation`). In Node, waar de unit-tests draaien, valt dat niet op. De nieuwe browsertest ving het.
- **Tests:** 369 unit-tests (waaronder nieuwe voor kluis, opslagplaatsen, wijzigingsbijhouder en opslaander), `tests/e2e/vault-app.mjs` met 89 controles (startscherm, kluis maken en openen, herstelcode, vergrendelen, twee apparaten en conflict, verlopen login, wachtwoord en herstelcode wijzigen, overzetten van oude gegevens, bestand op de pc, beveiligingsbeleid en lettertypen) en de bestaande 242 controles. De smoke-test draait nu via een lokale http-server, omdat de localStorage van Chromium op `file://` na het herladen soms leeg terugkwam.
- Niet getest met een echt bunq en niet met een tweede echte Google-gebruiker.

## 5.1.0 (2026-11-26)

Nieuw: **PayPal-transacties importeren** en een **knop Orders importeren op Verkopen**, met uitleg voor dropshipping.

### Nieuw

- **PayPal-transactiebestand** (Activiteit, Alle transacties, download-icoon, CSV; Nederlandse en Engelse kolomnamen). Lumika leest alleen drie soorten regels: een betaling van een klant, een terugbetaling aan een klant en een opname naar een bankrekening. Al het andere in het bestand (aankopen, abonnementen, stortingen vanuit een bank, terugbetalingen aan jou) wordt geteld, genegeerd en niet bewaard. Namen, e-mailadressen, adressen en telefoonnummers worden niet gelezen.
- **Koppelen aan je bestelling** op de transactiereferentie (Shopify, Payment Reference) of, als die ontbreekt, op precies hetzelfde bedrag binnen 2 dagen. Dat tweede geval staat in de controles als iets om na te kijken. Past een betaling bij meerdere bestellingen, dan wordt er niets gekoppeld.
- **PayPal-kosten** komen als kosten in de controlelijst (leverancier PayPal, soort Bankkosten, zonder btw), één per betaling. Omzet komt nog steeds alleen uit de Shopify-bestellingen.
- **Opnames** worden op je zakelijke bankrekening teruggezocht (zelfde bedrag, binnen 7 dagen, tekst met PayPal) en dan als afgestemd gemarkeerd. Een opname die er niet staat is geen fout: ze kan naar je privérekening zijn gegaan.
- **Terugbetaling aan een klant** wordt gemeld; je voegt zelf een creditnota toe, zoals bij Mollie en Shopify.
- **Orders importeren (Shopify CSV)**: een knop op Verkopen die het importscherm opent.
- **Dropshipping-uitleg** bovenaan het importscherm: bestellingen zijn je omzet, uitbetalingen (Shopify, Mollie, PayPal) leveren kosten en controle. Of het hele orderbedrag omzet is of alleen je marge, moet je met je boekhouder bespreken.

### Technisch

- Nieuw: `domain/import/paypal.js`; `ingest.js` herkent het bestand, `plan.js` heeft een PayPal-deel (`check:paypal`, sleutel `paypal:fee:<referentie>`), `tests/unit/paypal.test.js` en een nagemaakt bestand `tests/fixtures/import/paypal-transactions.csv` (alles verzonnen).
- Schema blijft 5.
- Niet in 5.1: zakelijke PayPal-uitgaven (Shopify, Google Ads, domeinen) bij de bunq-regel tonen waarop ze staan. Dat is een eventuele vervolgstap.

## 5.0.0 (2026-11-25)

Nieuw: **bovenbalk, dashboard met widgets en een Bank-pagina waar je transacties koppelt**. De indeling volgt het voorbeeld van boekhoudprogramma's als Gekko, in de eigen vormgeving van Lumika.

### Nieuw

- **Bovenbalk** op een computer: Dashboard, Facturen (nu met Verkopen), Kosten (Uitgaven, Bonnen, Terugkerend), de modules die je aan hebt staan (Uren, Verhuur, Transport), Bank (Transacties, Importeren, Privé) en Contacten. Rechts staan de bedrijfsnaam, een bel met meldingen en Instellingen. Op een telefoon blijft de tabbalk onderaan (Dashboard, Verkopen, Kosten, Bank, Meer).
- **Dashboard** met widgets: kerncijfers, aandachtspunten, KOR-grens of btw per kwartaal, omzet en onkosten per kwartaal, kosten van vorige maand, verkopen, nog niet betaald, te koppelen (bank en bonnen), vorige betalingen, uren, ritten, grafieken en de overzichten van je modules. Een melding als je bedrijfsprofiel niet compleet is. Met de knop *Widgets* kies je wat je ziet; *Standaard instellen* zet alles terug. De keuze geldt voor deze browser. Alles wat het oude Overzicht liet zien staat er nog, met dezelfde cijfers.
- **Bank-pagina**: alle geïmporteerde transacties (bankbestand of bunq) blijven bewaard in één lijst. Zoeken, periode, bedrag en status (Alle, Niet gekoppeld, Gekoppeld, Overig, Privé).
- **Transactie koppelen**: kies Zakelijk of Privé.
  - Geld dat uitgaat koppel je aan een bestaande uitgave. Staat er een uitgave met precies hetzelfde bedrag binnen 7 dagen, dan wordt die bovenaan voorgesteld; jij bevestigt. Of boek een nieuwe uitgave (het bedrag van de bank wordt het bedrag, een bon of foto kan erbij).
  - Geld dat binnenkomt koppel je aan één of meer verkopen, met het verschil tussen bank en verkopen in beeld. De bank maakt nooit zelf omzet; een gekoppelde verkoop staat daarna als betaald.
  - *Overig* markeert een regel zonder boeking, met een korte reden. *Privé* boekt een privé-storting of -opname.
  - Een koppeling kun je weer verwijderen. Verwijder je een uitgave, dan komt zijn bankregel vrij.
- **Import**: regels die je niet meteen kiest blijven nu bewaard als *Niet gekoppeld* (voorheen werden ze overgeslagen en kwamen ze terug). *Niet bewaren* bestaat nog voor regels die je echt niet wilt.
- **Verkopen** heet nu zo in het menu en op de pagina.

### Technisch

- **Schema 5**: bankregels krijgen `name` (tegenpartij), de statussen `open`, `linked`, `other` en `private` en `entryIds` (de boekingen waaraan ze gekoppeld zijn). Migratie van 4: *matched* en *neutral* worden `other`; *booked* en *prive* blijven alleen zo als hun boeking (via de bronsleutel) nog bestaat, anders `open`. Validatie controleert de koppelingen (één uitgave per betaling, een boeking hoort bij hoogstens één regel).
- Nieuw: `domain/bank-lines.js` (regels voor koppelen, filteren, verschil), `ui/transactions.js`, `ui/views/bank-page.js`, `ui/views/topbar.js`, `ui/views/dashboard.js`, `ui/views/widgets.js`, `ui/views/attention.js`, `store/dashboard-prefs.js`.
- Het oude overzicht (`views/overview.js`) is vervangen door het dashboard. De demo-cijfers van het oude overzicht worden nog steeds in de browsertest vergeleken met de basislijn.
- Niet in 5.0: facturen en offertes (6.0), uren en ritten uitgebreid (7.0), rapportage, documenten en downloads (8.0). ING en Rabobank via Enable Banking is uitgesteld.

## 4.0.0 (2026-11-17)

Nieuw: **Bankkoppeling met bunq**. Je haalt je transacties rechtstreeks uit bunq, zonder bestand, en ze komen in dezelfde controlelijst als een bankbestand. Je gegevens blijven in je browser.

### Nieuw

- **Koppelen** op de pagina Import: je vult het adres van je eigen Worker en je bunq API-sleutel in. Lumika registreert zich bij bunq, toont je rekeningen (alleen de laatste vier cijfers van het IBAN) en onthoudt de koppeling in deze browser.
- **Transacties ophalen** vanaf een datum die je kiest (standaard een week voor de laatste keer, of 1 januari). Alleen euro's; andere valuta worden gemeld en overgeslagen. Elke transactie heeft het bunq-nummer als sleutel, dus opnieuw ophalen boekt niets dubbel.
- **Bonnen koppelen** werkt hetzelfde als bij een bankbestand: alleen bij een exact bedrag binnen 7 dagen, en jij bevestigt.
- **Dubbele betaling uit twee bronnen:** staat dezelfde dag en hetzelfde bedrag al bewaard uit de andere bron (bankbestand of bankkoppeling), dan staat de regel op Overslaan met een waarschuwing.
- **Foutmeldingen** noemen de stap (verbinding, registreren, inloggen, rekeningen, transacties) en wat bunq antwoordde. De sleutel staat er nooit in.
- **Ter controle** toont Lumika na het ophalen het ruwe tijdstip van de eerste transactie in het antwoord van bunq, zodat je de tijdzone kunt vergelijken met je bunq-app.

### De Worker

- Nieuwe map `worker/`: een klein Cloudflare Worker-programma dat alleen een paar bunq-aanroepen doorgeeft (installation, device-server, session-server, rekeningen en transacties lezen). Het bewaart niets, logt niets en kan geen betalingen doen. Opzetten: zie `worker/README.md`.
- De handtekeningen van de aanvragen worden in Lumika zelf gemaakt (sleutel in je browser).

### Technisch

- `bank/bunq.js` (protocol, ondertekenen, lezen), `store/bank-link.js` (sleutels apart van je data; nooit in een back-up of export), `ui/bank.js` en `ui/views/bank-link.js`.
- Geen schemawijziging: schema blijft 4.
- Tests met een nagebouwde bunq die de handtekeningen controleert, en een browsertest van het hele pad.
- Niet getest tegen het echte bunq: mijn omgeving komt niet bij bunq. Zie de README van de Worker voor wat jij moet controleren.
- Niet in 4.0: ING en Rabobank (gepland voor 5.0, via een erkende tussenpartij), automatisch ophalen op de achtergrond, automatisch uitlezen van bonnen.

## 3.0.0 (2026-11-16)

Nieuw: **Bonnen**. Je maakt een foto van een bon of factuur en koppelt die aan een uitgave of een afschrijving. Daarnaast een mobiele opzet met tabbalk en plusknop.

### Nieuw

- **Bonnen-pagina:** foto maken, uit je galerij kiezen of een afbeelding uploaden. Foto's worden verkleind (langste zijde 1600 pixels, ongeveer 300 kB) en bewaard in je browser, apart van je boekhouddata. Er wordt geen bestandsnaam bewaard.
- **Bon eerst:** je kunt een foto maken en pas later de gegevens invullen, de bon als uitgave boeken, of koppelen aan een bestaande uitgave.
- **Koppelen:** Lumika stelt een uitgave voor met exact hetzelfde bedrag en een datum binnen 7 dagen van de bon. Jij bevestigt elke koppeling. Zonder bedrag op de bon wordt niets voorgesteld.
- **Bonnen in de import:** bij een bankafschrijving die je als uitgave boekt, kies je de bon erbij. Een bon wordt voorgekozen als precies één bon past; passen er meer, dan kies je zelf. Het bedrag van de bank wordt geboekt; wijkt de bon af, dan staat er een waarschuwing.
- **Foto direct bij een uitgave** ("+ foto" in de uitgavenlijst) en een teller met de gekoppelde foto's.
- **Verwijderen:** bij een uitgave met foto's kies je of de foto's blijven (de bon staat dan weer open) of ook verwijderd worden.
- **Back-up met foto's:** een vinkje bij Instellingen. Zonder vinkje blijft het bestand klein.
- **Filter Zonder bon** bij Uitgaven en een melding op het Overzicht als bonnen nog niet gekoppeld zijn.
- **Telefoon:** een tabbalk onderaan (Overzicht, Verkoop, Uitgaven, Bank), een plusknop met menu (foto maken, uit galerij, bestand, handmatig) en een Meer-menu. Op de computer blijft de zijbalk.

### Technisch

- Opslagindeling **schema 4** (`receipts`). Schema 3, 2 en 1 worden automatisch omgezet.
- Foto's staan in IndexedDB (`store/photos.js`); zonder IndexedDB (bijvoorbeeld een privévenster) blijven ze alleen in het geheugen en toont de pagina een waarschuwing.
- Back-upbestanden mogen nu veel groter zijn (limiet 150 miljoen tekens) en bevatten optioneel `photos` (JPEG als data-URL per bon).
- Niet in 3.0: PDF's als bon, automatisch uitlezen van bonnen, bankkoppeling via API (gepland voor 4.0).

## 2.0.0 (2026-11-15)

Nieuw: **Import**. Je leest exports van Shopify, Mollie, Google Ads en je bank in, Lumika maakt een controlelijst en boekt pas wat jij bevestigt.

### Nieuw

- **Import-pagina** (onder Beheer). Bestanden worden herkend aan hun kolommen: Shopify-bestellingen, Mollie-afrekening, Shopify-uitbetalingen, Google Ads-transactierapport en bankbestanden (bunq, ING en vergelijkbare CSV's; onbekende bankbestanden koppel je zelf kolom voor kolom). De bestanden blijven in je browser en worden niet bewaard.
- **Omzet komt alleen uit Shopify-bestellingen** (besteldatum, klant "Webshopklant", omschrijving "Shopify #1002", geen persoonsgegevens). Mollie, Shopify Payments, Google en de bank worden daaraan gekoppeld of leveren kosten en privé-boekingen op; een bankregel wordt nooit omzet, dus niets telt dubbel.
- **Kosten uit de import:** Mollie-kosten, Shopify Payments-kosten, Shopify Collective-inkoop en Google Ads per volledig afgelopen maand. Een betaling aan Google is geen kost.
- **Terugbetalingen** worden gemeld in de controlelijst en niet automatisch geboekt.
- **Elke bankregel krijgt een zichtbare status** (afgestemd, geboekt als uitgave, privé of neutraal met reden). Overgeslagen regels worden niet bewaard. Er wordt alleen datum, bedrag en een korte omschrijving bewaard, nooit een rekeningnummer (IBAN's worden direct onleesbaar gemaakt).
- **Per bankbestand kies je: zakelijke rekening of privérekening.** Regels van een privérekening bevestigen alleen wie iets betaalde en worden niet bewaard.
- **Herkenningsregels** voor terugkerende bankregels (bevat tekst, dan uitgave, neutraal of privé).
- **Opnieuw importeren is veilig:** elke boeking onthoudt uit welke regel ze komt, dus dezelfde bestanden nog eens inlezen boekt niets dubbel.
- **Privé-pagina:** privé-stortingen en -opnamen, ook "in natura" (een zakelijke kost die je met privégeld betaalde). Ze tellen niet mee voor omzet, kosten, winst of btw en staan wel in de CSV-export.
- **Buitenlandse leverancier** als vinkje bij uitgaven, met een waarschuwing op Uitgaven en het Overzicht dat de btw verlegd kan zijn. Lumika rekent die btw niet uit.

### Technisch

- Opslagindeling **schema 3** (privé-boekingen, bankregels, herkenningsregels, bronsleutels). Schema 2 en 1 worden automatisch omgezet; een nieuwere indeling wordt geweigerd.
- Nieuwe laag `domain/import` met een eigen CSV-lezer en per bron een parser; fixtures met verzonnen gegevens. 220 unit-tests en 134 browsercontroles.

## 1.1.0 (2026-11-10)

Een grondige opschoning van de code, zonder nieuwe functies. Alles wat je in 1.0 zag werkt nog, met dezelfde cijfers (zie de afronding hieronder).

### Gewijzigd

- **Geld in hele centen.** Bedragen worden niet meer als kommagetal opgeslagen, zodat optellen altijd klopt. De btw wordt per boeking afgerond op hele centen (half omhoog, ook bij creditnota's), niet over een totaal. Hierdoor kan een som van kosten één cent afwijken van 1.0: de voorbeeldgegevens geven nu € 14.029,77 aan kosten, in 1.0 was dat € 14.029,76. Omzet en verkooptotalen zijn onveranderd.
- **Nieuwe opslagindeling (schema 2)** onder de sleutel `lumika.data`. Gegevens van versie 1 worden bij het openen automatisch omgezet; de oude opslag blijft ongemoeid staan als vangnet. Uren en kilometers staan in honderdsten opgeslagen.
- **Strengere controle bij terugzetten** van een back-up: elk veld wordt gecontroleerd en een kapot bestand wordt als geheel geweigerd, met een melding waar het misgaat. Back-ups van versie 1 kunnen nog steeds worden teruggezet.
- **Bevestiging bij veel boekingen tegelijk.** Een terugkerende boeking of verhuurobject dat meer dan 12 boekingen aanmaakt, vraagt eerst om bevestiging. Meer dan 240 wordt geweigerd. In 1.0 werden er stilzwijgend tot 240 aangemaakt.
- Automatische factuurnummers volgen de factuurdatum, ook als meerdere terugkerende facturen tegelijk worden aangemaakt.
- Een betalingstermijn van 0 dagen wordt gerespecteerd (in 1.0 werd dat 14 dagen).
- Een factuur bewerken laat de vervaldatum staan zolang de factuurdatum niet verandert.
- De back-up bevat nu zijn eigen back-upmoment.
- CSV: bedragen met twee decimalen (`36,00`) en tekst die met `=`, `+`, `-` of `@` begint wordt onschadelijk gemaakt zodat Excel er geen formule van maakt.
- Teksten over belastingregels nagelopen tegen officiële bronnen: de KOR-melding (afmelden, voorgaand jaar), het 90%-criterium bij belaste verhuur, 10 jaar bewaren van gegevens over onroerende zaken en de rubrieken in de btw-aangifte. Beweringen die niet te controleren waren zijn verwijderd of als zodanig aangeduid.

### Opgelost

- Een back-up of opgeslagen gegevens met een echt tijdstip (bijvoorbeeld het moment van aanmaken) werd bij het herladen als onleesbaar afgewezen. Opgeslagen gegevens die onleesbaar zijn worden nu bewaard onder een aparte sleutel en nooit overschreven, ook niet bij een tweede keer.
- Een terugkerende boeking waarvan je de dag van de maand wijzigt boekte die maand soms twee keer.
- Categorienamen als `constructor` gaven `NaN` in de totalen.
- Id's van verhuurobjecten van meer dan 59 tekens konden na terugzetten niet meer worden geladen.

### Technisch

- Code opgesplitst in lagen (`core`, `domain`, `store`, `modules`, `ui`) met modules via een register; één bron voor de versie; een build die één bestand maakt.
- 171 unit-tests en 110 browsercontroles (met vaste datum 2026-11-08), ESLint, `node --check` op elk bestand en op het gebouwde script, en GitHub Actions voor dit alles.

## 1.0.0 (2026-11-07)

Eerste versie: kern met modules Uren, Webshop, Verhuur en Transport als één bestand.
