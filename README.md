# 🎪 Festivalspillet

Et samarbejdende multiplayer-spil i browseren (computer og mobil/touch). Spillerne
starter forskellige steder omkring en festival, skal svare på spørgsmål for at komme
forbi vagter og stande og hjælper hinanden undervejs. Til sidst mødes holdet foran
hovedscenen, hvor festivalnavnet og det hemmelige hovednavn afsløres.

Spillet er et klassisk top-down eventyr: man går rundt på et kort, og bomme spærrer vejen,
indtil man har løst en opgave.

## Kom i gang

Kræver Node.js 18 eller nyere. Der er ingen npm-afhængigheder.

```bash
npm start            # eller: node server.js
```

Åbn http://localhost:3000, og tryk **Start et nyt spil**. Del koden (fx `K7QM2X`) eller linket
`http://…/?s=K7QM2X` med de andre spillere.

## Julegaven (første skærm)

Spillet starter som en indpakket julegave med snefald. Man indtaster en fælles kode, og så går sløjfen op,
låget flyver af, og der kommer lys, glimmer og "Jingle Bells". Ud af æsken stiger et julekort med en hilsen,
og "Start spillet" fører videre til spillet. Forkert kode får gaven til at ryste.

Indstilles i `config/festival.json` under `gift`:

| Felt | Betydning |
|---|---|
| `code` | Koden, ens for alle. Store/små bogstaver og mellemrum er ligegyldige. Tom (`""`) = gaven åbnes med et tryk. |
| `intro`, `hint` | Teksten over gaven og ved kodefeltet. |
| `title`, `message`, `button` | Julekortet, der kommer frem, og knappen til at starte spillet. |

- Fjern hele `gift`-blokken for at springe gaven over.
- Har man pakket gaven op én gang på en enhed, går man direkte videre næste gang. Skifter I koden, skal gaven
  pakkes op igen.
- Links og QR-koder til et spil viser også gaven først og går derefter direkte til karaktervalget.
- I Node-versionen sendes koden aldrig til browseren. I Pages-versionen står den i `config/festival.json`, som
  alle kan hente.

## Selfie-avatar og 3D-look

**Billede af sig selv:** På "Lav din festivalgænger" kan man trykke **📸 Tag et billede**. På mobil åbner det
frontkameraet, på computer kan man vælge et billede eller trykke **💻 Brug webkamera**. Derefter vises en lille
editor, hvor man trækker og zoomer, så ansigtet fylder cirklen. Billedet gemmes i 160×160 (ca. 4-10 KB) og bliver
figurens ansigt og vises også på holdlisten og i pilene mod medspillere. Det huskes på enheden til næste gang, og man
kan fjerne det igen.

- **🎨 Lav billedet om til en tegning** (flueben i editoren, slået til som standard): billedet gøres til en
  illustration med bløde farveflader, lidt kraftigere farver og mørke konturer, så det passer til spillets tegnede
  stil. Det sker på telefonen, før billedet sendes. Fjern fluebenet for at bruge det almindelige foto. Valget huskes.

- Billedet deles kun med holdet i det aktuelle spil. Node-serveren gemmer det kun i hukommelsen, så længe
  spillet findes.
- I GitHub Pages-versionen sendes billedet via de samme veje som resten af spillet (MQTT-relay og P2P). Den
  offentlige MQTT-server er åben for alle, der kender spillets kode – brug evt. en egen server (se nedenfor).
- Artifact-versionen viser kun ens eget billede. Medspillere ser emojien.

**3D-look (2,5D):** Spillet er stadig et 2D-spil (det kører hurtigt på alle mobiler), men tegnet, så det ligner 3D:
- **3D-kamera:** Banen vippes bagover med perspektiv, så det fjerne bliver mindre. Tryk på skærmen regnes om
  gennem perspektivet. Kan slås fra i hold-vinduet (👥 → "3D-kamera"), fx hvis en ældre telefon bliver langsom.
- Træer, boder, hegn, biler, telte, stande, scene og huse har højde, lys fra øverste venstre hjørne og slagskygger,
  og man går *bag* dem.
- Spillerne er små 3D-figurer med krop, ben og sko, arme med hænder, der svinger, når man går (og ryger i vejret,
  når man danser), og et kugleformet hoved (selfie eller emoji) med lys og skygge. Ens egen figur har en lysende ring
  om fødderne.
- **I ægte 3D** (se næste afsnit) er figurerne rigtige 3D-dukker: ben og arme svinger, når de går, de vender den vej,
  de går, trækker vejret og kigger lidt rundt, når de står stille, og danser med armene i vejret. Hovedet er en
  kugle med hår ovenpå og bagpå og ansigtet foran: ens billede (eller tegning) sidder som ansigt på kuglen, og hud- og
  hårfarven hentes fra billedet, så det glider sammen. Uden billede får figuren et tegnet ansigt, og emojien sidder
  på trøjen. Festivalgæsterne er de samme dukker med tegnede ansigter.
- Over hele billedet ligger sollys, dis mod "horisonten" og en let vignet.

## Ægte 3D (prøveversion, Babylon.js)

Ud over 2,5D-looket kan spillet køre i rigtig 3D med [Babylon.js](https://www.babylonjs.com/). Det er en
prøveversion: 2D-versionen er stadig standard, og alt andet (poster, spørgsmål, hold, natten) er det samme. Finalen
vises altid i 3D i førsteperson, hvis enheden kan (se **Finale** under *Spillets gang*).

- **Slå til:** tilføj `?3d=1` til adressen, fx `https://rodiano.github.io/scene-what/?3d=1`, eller sæt flueben i
  hold-vinduet (👥 → "Ægte 3D"). Valget huskes på enheden. **Slå fra:** `?3d=0` eller fjern fluebenet.
- 3D-motoren (ca. 1,8 MB, ca. 420 KB pakket) hentes kun, når 3D er slået til. Kan enheden ikke vise 3D (WebGL), eller
  fejler indlæsningen, kører spillet videre i 2D.
- **Skift mellem førsteperson og oppefra** med kameraknappen i toppen (eller tasten C på computer). Knappen viser det,
  man skifter TIL, og valget huskes på enheden:
  - 👀 **Førsteperson** (standard): man ser festivalen med egne øjne (ens egen figur er skjult).
  - 🛰️ **Oppefra**: det skrå kamera, hvor man går med joystick/piletaster mod nord/syd/øst/vest.
  - Knappen findes også i 2D: et tryk på 👀 henter 3D og går direkte i førsteperson (uden at genindlæse siden).
  - 🧍 **Bag skulderen** (kameraet står lige bag ens figur og rykker tættere på, hvis et træ, en bod eller et hus står i
    vejen) vælges i adressen med `?cam=skulder`. Også `?cam=fp` og `?cam=oppefra` virker.
- **Styring bag skulderen og i førsteperson:** træk joysticket op for at gå frem (ned = baglæns) og til siden for at
  dreje. Med to fingre (den anden finger et sted på skærmen) kigger man rundt og op/ned. På computer: ↑/↓ eller W/S
  går, ←/→ eller A/D drejer, og højre museknap (eller shift + træk) kigger rundt. Når koncerten starter, vender man
  automatisk mod scenen. Man trykker stadig på poster for at åbne dem.
- **Minikort** (nederst til venstre, bag skulderen og i førsteperson): drejer med én, så op altid er fremad, og N viser
  nord. Det viser kun det, man har udforsket, plus de stande, man mangler, holdkammeraterne (prikker) og det næste mål
  (gul cirkel – ligger målet langt væk, sidder den i kanten og peger). Tryk på minikortet for at se hele
  oversigtskortet med nord opad og navnene på områderne.
- Tågen, bommene, standene, scenen, lysguirlanderne, sommerhuset og natten (lygte, mørke, pil mod
  overnatningsstedet) findes også i 3D.
- Under koncerten spiller bandet (figurer med instrumenter i farverne fra `band.members`) på scenen, publikum danser
  foran scenen, og hovednavnet ruller over LED-skærmen.
- På telefoner sænkes opløsningen lidt, så det kører glat.

**For udviklere:** 3D-laget ligger i `public/game3d.js`. Motoren er en udtyndet Babylon-pakke i
`public/vendor/babylon-lite.js`, bygget fra `tools/babylon-entry.js`. Skal den bygges om (fx ny Babylon-version):

```bash
npm install
```

```bash
npm run build:babylon
```

## Liv på festivalen

- **Festivalgæster:** ca. 30 gæster går rundt på festivalpladsen, Camp Sydney, Camp Rio, Camp Rom, ved
  Hovedindgangen, på parkeringen og ved Vig Station. Seks danser foran HeartBeat-teltet, og tre står i kø ved madboden.
  Antallet pr. område står ved områderne (`npc`) i `public/world.js`. De sender af og til en lille reaktion.
  Gæsterne er kun pynt (de findes hos hver spiller for sig og påvirker ikke spillet).
- **Dans:** står man stille tæt på HeartBeat-teltet (eller ved hovedscenen i finalen), danser figuren i takt med armene i
  vejret.
- **Reaktioner:** 😀-knappen i topbjælken sender 👋 💃 🎉 ❤️ 😂 🤘 👍 🙌 – holdet ser dem i en boble over ens
  hoved. 💃 🎉 🤘 og 🙌 får figuren til at danse et øjeblik.
- **Flag og lys:** flagguirlander og lyskæder hænger over festivalpladsen og campingpladsen og svajer i vinden.
- **Fra eftermiddag til aften:** lyset følger holdets fremskridt – fra eftermiddag over solnedgang til aften, hvor
  lyskæderne gløder. Finalen foregår om aftenen.
- **Detaljer:** musiknoder fra HeartBeat-teltet, grillrøg fra madboden, sommerfugle og støv under fødderne.

## Natten efter koncerten (overnatning)

Overnatningen er et efterspil til finalen:

1. Når bandet eller finalevideoen har spillet i `stay.tiredAfterSeconds` sekunder (standard **120**), dæmpes
   scenen: *"🥱 Puha… sikke en fest! Du er godt træt nu…"*. Musikken toner ud, og man står igen på kortet,
   som nu ligger i mørke. Man har en lygte omkring sig, lanternerne ved teltene lyser, der er ildfluer og
   fårekyllinger (eller jeres egen `music.night`), og man går lidt langsommere og gaber en gang imellem 🥱.
   Alle bomme står åbne om natten, så alle kan nå campingpladsen og feriebyen, uanset hvor de startede.
   Tiden måles på hver enkelt enhed fra det øjeblik, bandet (eller videoen) går på scenen der.
   **Går man ud fra koncertpladsen** (gennem lågen ved Scenevagten), mens koncerten spiller, bliver det nat med det
   samme for én, og man bliver spurgt om overnatning, også selvom tiden ikke er gået endnu.
2. En gul pil viser vej ned til skiltet 🏕️ ved campingpladsen: *"Kan du lide at sove i telt?"*
   - **Ja:** man finder en ledig plads på campingpladsen og trykker **⛺**. Teltet slås op i ens egen farve, og
     man falder i søvn. Holdet kan se teltet med "z z z" over.
   - **Nej:** stien til feriebyen bygges ud flise for flise mod vest, og lågen i hækken åbner sig. Ved døren til
     **sommerhuset** vises et billede og en tekst, og man vælger **"🛏️ Overnat her"**.
3. Mens man sover, vises en **Godnat**-skærm med måne og stjerner og en liste over, hvem der sover hvor, og hvem
   der stadig leder. Man kan stå op igen med 🔦.
4. Når **hele holdet** sover, står solen op: **☀️ Godmorgen!** med festivalens navn, dato og sted.

Før koncerten svarer skiltet kun *"🌙 Overnatning? Det finder du ud af, når koncerten er slut!"*, og stien til
feriebyen er lukket. Admin kan prøve natten med det samme med **🌙 Spring frem til natten** i 🛠️-menuen.
Det gælder kun på den enhed, man trykker på.

Indstilles i `config/festival.json` under `stay` (alle felter er valgfrie):

| Felt | Betydning |
|---|---|
| `tiredAfterSeconds` | Sekunder, showet kører, før man bliver træt (standard 120, mindst 5). |
| `tiredTitle`, `tiredText`, `tiredCaption` | Overskrift og tekst, når natten falder på, og teksten over scenen. |
| `morningText` | Teksten på "Godmorgen"-skærmen. |
| `question`, `yes`, `no` | Spørgsmålet ved skiltet og svarene på ja/nej. |
| `title`, `text`, `button` | Overskrift, beskrivelse og knaptekst ved sommerhuset. |
| `image` | Billede af overnatningsstedet, fx `media/sommerhus.jpg` (læg filen i `media/`) eller et `https://`-link. `null` = en tegnet pladsholder. Billedet vises i 16:10 og beskæres i kanterne. |
| `link` | Valgfrit `https://`-link til mere information ("Se mere ↗"). |

## Kortet (inspireret af Vig Festival)

Kortet i `public/world.js` er bygget efter Vig Festivals oversigtskort
(https://vigfestival.dk/praktisk-info/oversigtskort/):

- **Mod nord** Ravnsbjergvej med **Hovedindgangen**, **mod øst** Holbækvej med **Parkering Holbækvej**,
  **Indgang Holbækvej** og **Vig Station**.
- **På pladsen:** **Stor Scene** bag hegnet øverst, **Bodgade** med madboder og barer, **HeartBeat** mod vest,
  **Viggos Verden** (børneområdet) mod øst og **Hønsegården/Hønsehuset** mod syd.
- **Campingpladser:** **Camp Rom** og **Camp Rio** mod vest og **Camp Sydney** mod syd, hvor man overnatter i telt.
  **Feriebyen** med sommerhuset ligger bag hækken vest for Camp Sydney.

Vil I flytte noget, så ret tegnene i `MAP` og kør `npm run check`, som tjekker, at alle veje hænger sammen.

## Spillets gang

1. **Session:** Én spiller opretter spillet og får en kode på 6 tegn. Kun dem med koden kommer ind.
2. **Avatar:** Man vælger navn, figur og farve. Spillerne fordeles på 4 startsteder:
   Hovedindgangen (ved Ravnsbjergvej), Parkering Holbækvej, Vig Station og Camp Rio.
3. **Ruten:** Hvert startsted har 2 bomme med temaspørgsmål, fx Billetkontrollen og Armbåndspåsætningen,
   Parkeringsvagten og Tasketjekket ved Holbækvej, Cykelvagten og ReturBoden, Campingvagten og Vandposten.
4. **Festivalpladsen:** Her ligger 6 stande: Madboden i Bodgade, Vig Festival Merch, MocktailBaren,
   HeartBeat-teltet, Førstehjælp & info og Toiletkøen. Spiller man alene, skal man have `STAMPS_REQUIRED` stempler (standard 3).
   **Er I flere i spillet**, åbner Scenevagten først, når holdet tilsammen har klaret alle 6 stande
   (det er nok, at én på holdet klarer hver stand). Topbjælken og kortet viser holdets stempler,
   og Scenevagten fortæller, hvilke stande der mangler.
5. **Scenevagten:** Spørgsmålet her lukker op til hovedscenen, som indtil da er skjult under en presenning.
6. **Finale – i førsteperson:** Når alle online spillere står foran scenen, starter finalen. Er der en
   finalefilm (`media/finale-video.mp4`), vises den først, og resten kommer, når den er færdig (se
   *Finalefilmen*). Afslører filmen selv navn og sted (`finaleVideoReveals`), åbner plakaten bare bagefter med
   baggrundsmusik. Derefter ser man showet med egne øjne fra publikum i 3D. Holdet stiller sig side om side bagerst på pladsen, med festivalgæster foran og et
   rødt scenetæppe med et stort "?" foran scenen. Lyset dæmpes, to følgespots leder over tæppet, der tælles
   ned fra 3, og tæppet falder. Derefter afsløres festivalens navn, dato og sted og til sidst det hemmelige
   hovednavn – med farvede lyskegler, lasere, konfetti og jubel, mens publikum danser med armene i vejret.
   Så går bandet på scenen (figurer med guitar, mikrofon, trommer og bas), og hovednavnet ruller over
   LED-skærmen. Navne og line-up står som tekst øverst på skærmen. Man kan kigge rundt ved at trække på skærmen
   (eller ←/→ på computer). Kommer man til eller genindlæser under finalen, ser man forløbet én gang i den
   fane. Man kan springe forløbet over.
   - Spiller man i 2D, hentes 3D til finalen (motoren hentes i forvejen, når Scenevagten har lukket op), og når
     man lukker finalen med "Til festivalen", spiller man videre i 2D. Er 3D slået fra med `?3d=0` (eller
     fluebenet "Ægte 3D"), eller kan enheden ikke vise 3D, vises den tegnede scene som før, hvor holdets figurer
     står forrest i publikum, set bagfra.

**Plakaten (🎤):** Plakaten vises først, når finalen er i gang (knappen 🎤 dukker op, og "Se plakaten" i
finalen og om natten). Festivalens navn, dato, sted og hovednavn sendes slet ikke til browserne, før hele
holdet står samlet foran scenen.

**Hjælp:** Ved hvert spørgsmål kan man få 2 hints. Når man har brugt sine hints eller svaret forkert
2 gange, kan man trykke **Spørg holdet**. Medspillerne får besked og kan sende forslag. Forslagene
vises live hos spilleren, og hver svarmulighed får et 👥-mærke med antal stemmer. Der er også en
holdchat. Efter 5 forkerte svar med alle hints brugt tilbyder vagten at lade én gå videre,
så ingen sidder helt fast.

**Styring:** På mobil trækker man på skærmen (en joystick dukker op), og tryk på en post åbner den.
På computer bruger man piletaster eller WASD og E/mellemrum. Man åbner også en post ved at gå ind i den.

## Tilpasning: jeres egen festival

Alt indhold styres fra eksterne filer. Koden skal ikke ændres.

| Fil | Indhold |
|---|---|
| `config/festival.json` | Festivalnavn, tagline, dato, sted, kunstnere, hemmeligt hovednavn, slutbesked, musik og band. |
| `config/questions.json` | Alle spørgsmål (134), svar og hints pr. post. Mindst ét spørgsmål pr. post. |
| `media/` | Jeres musik (mp3/wav/ogg/m4a) og evt. et bandbillede (png/jpg/webp/svg). |
| `public/world.js` | Kortet (ASCII), posternes navne/emojis, startsteder, figurer og farver. |

**Sådan skifter I festivalen ud** (`config/festival.json`). Filen indlæses, når spillet starter, og har et
afsnit pr. emne:

```json
{
  "festival": {
    "name": "JERES FESTIVAL",
    "tagline": "En kort undertitel",
    "date": "1.–3. juli",
    "place": "Stedet",
    "headlinerTeaser": "Aftenens hemmelige hovednavne er...",
    "finaleMessage": "Tak for i dag!"
  },
  "artists": {
    "headliners": ["HOVEDNAVN 1", "HOVEDNAVN 2"],
    "lineup": ["Kunstner 1", "Kunstner 2", "Kunstner 3"]
  },
  "game": { "stampsRequired": 3 },
  "music": {
    "background": "media/jeres-baggrund.mp3",
    "backgroundVolume": 0.35,
    "finale": "media/jeres-finale.mp3",
    "finaleVolume": 0.8,
    "finaleVideo": null,
    "night": "media/jeres-natmusik.mp3",
    "nightVolume": 0.4
  },
  "band": {
    "members": [
      { "role": "guitar", "name": "Navn", "color": "#ff4f8b" },
      { "role": "vokal", "name": "Navn", "color": "#ffb627" },
      { "role": "trommer", "name": "Navn", "color": "#2ec4b6" },
      { "role": "bas", "name": "Navn", "color": "#7b2ff7" }
    ],
    "image": null
  },
  "stay": { "tiredAfterSeconds": 120, "…": "se Natten efter koncerten" },
  "gift": { "…": "se Julegaven" },
  "adminKey": "hemmelig-nøgle"
}
```

- `artists.headliners` er en liste med ét eller flere hemmelige hovednavne. De afsløres i finalen, hvert på sin
  linje. Plakaten viser undervejs kun, hvor mange der er ("2 HEMMELIGE HOVEDNAVNE").
- `artists.lineup` er listen med de øvrige kunstnere. De vises på plakaten og i finalen.
- **Hent line-up'en fra festivalens hjemmeside:** `npm run lineup` henter kunstnerne fra
  https://vigfestival.dk/lineup/ og skriver dem i `artists` (kun den blok ændres). Vælg hovednavn med
  `npm run lineup -- --hovednavn "Scarlet Pleasure"` (kan gentages for flere), ellers beholdes det nuværende.
  `--vis` viser bare listen uden at gemme, og `--url` henter fra en anden side med samme opbygning.
- Den ældre, flade struktur (`festivalName`, `headliner`, `lineup` osv. øverst i filen) virker stadig.
- **Hemmeligt indtil finalen:** navn, undertitel, dato, sted og hovednavne vises først, når hele holdet står foran
  scenen. Skriv ikke hovednavnene i `lineup`.
- **Musik:** Læg jeres filer i `media/`, og skriv stien i `music`. `background` looper under hele spillet og tones ud,
  når lyset dæmpes i finalen. `finale` looper, når bandet går på scenen. `night` looper om natten efter koncerten
  (fra man bliver træt, til solen står op) med `nightVolume` (standard 0,4). Uden `night` bruges syntetiske
  fårekyllinger. Et fuldt `https://`-link virker også.
  Sæt et felt til `null` for at slå det fra.
  **Lyden kommer fra scenen:** Musikken under spillet lyder, som om den spiller fra hovedscenen. Den bliver
  højere og klarere, jo tættere man kommer, og svagere og mere dump langt væk (ned til 3 % i det fjerneste hjørne). Retningen høres
  i stereo. Bløde lydbølger fra scenen viser, hvor lyden kommer fra. I finalen spiller den for fuld styrke.
  Afstand, dæmpning og retning kræver, at filen ligger på samme adresse som spillet (fx i `media/`). Ved et link
  til en anden side styres kun lydstyrken (og på iPhone slet ikke). Uden `finale` bruges den indbyggede syntetiske musik. Lyden starter
  ved første tryk på siden (browsernes regel), og 🔊-knappen slår den fra og til. Demo-filerne
  `media/demo-*.mp3` er lavet med `tools/make-demo-music.py` og må frit udskiftes.
- **Finalefilmen – vises først:** Læg en video i `media/` med navnet `finale-video.mp4` (eller `.webm`,
  `.mov`, `.m4v`), eller skriv et YouTube-link eller en sti i `music.finaleVideo`. Så starter finalen med filmen,
  stort midt på skærmen med lyd, og scenen bagved er mørklagt. **Alt det andet kommer først, når filmen er færdig:**
  lyset dæmpes, nedtælling, tæppet falder, festivalens navn, hovednavn og line-up, og til sidst går bandet på med
  `finale`-musikken (eller den indbyggede musik). Filmen spilles én gang (ikke i ring).
  - "Spring over ⏭" under filmen springer kun filmen over. Bagefter springer knappen resten af showet over.
  - Vil browseren ikke starte filmen med lyd af sig selv (typisk iPhone, hvis man ikke har trykket på siden for
    nylig), står filmen stille med en stor "▶️ Tryk for at se filmen"-knap, så man ikke går glip af lyden i starten.
  - Ved et YouTube-link opdager spillet også, når filmen er slut.
  - Vil I hellere have den gamle rækkefølge (videoen til sidst, i stedet for bandet), så sæt
    `"finaleVideoFirst": false` i `music`. Findes der ingen video, eller kan den ikke afspilles, kommer resten med
    det samme som før.
  - **Afslører filmen selv navn og sted?** Sæt `"finaleVideoReveals": true` i `music` (det er slået til i
    `config/festival.json`, fordi vores film slutter med "VI SKAL PÅ VIG FESTIVAL 2027"). Så kommer der ingen
    nedtælling, intet tæppe og ingen afsløring bagefter. Når filmen er færdig (eller springes over), åbner plakaten
    med festivalens navn, dato, sted, hovednavn og alle kunstnere, og baggrundsmusikken (`music.background`)
    spiller. Plakaten kan lukkes, og man spiller videre ved scenen. Kan filmen ikke afspilles, kører det normale
    show i stedet.
  - I artefakt-versionen (én fil) er der ingen musik eller video.

  Brug mp4 (H.264/AAC), som alle browsere kan afspille. Hold filen under 100 MB (GitHubs grænse pr. fil),
  gerne langt under, så den indlæses hurtigt på mobil. YouTube-videoer starter med lyd i de fleste browsere,
  fordi spilleren allerede har trykket på siden. Ellers vises YouTubes egen afspilknap. Lukker man finalen, stopper
  videoen, og `finale`-musikken spiller videre fra scenen.
  **Forhåndshentning:** Få sekunder efter at spillet er startet, hentes videofilen i baggrunden med lav prioritet,
  så den starter med det samme i finalen. Man kan følge det i hold-vinduet (👥). Filer over 400 MB (150 MB på
  mobil), eller når telefonen sparer på data, hentes ikke helt. Dér begynder browseren i stedet at buffere starten
  af videoen. Ved YouTube åbnes forbindelsen på forhånd.
  Node-serveren og Pages-bygget oplyser selv, om der ligger en `finale-video.*` i `media/`. (Byg Pages igen efter at
  have lagt en video ind, hvilket workflowet gør automatisk ved push.)
- **Bandet på scenen:** `members` er 1–6 medlemmer med `role` (`guitar`, `bas`, `vokal`, `trommer` eller `keys`),
  et valgfrit `name` og en `color` til kantlyset. Trommeslageren står bagest i midten. Sæt `image` til fx
  `"media/band.png"` (gerne med gennemsigtig baggrund) for at vise et rigtigt billede i stedet for figurerne.

**Hvor læses filerne fra?**
- **Node-versionen:** `config/` og `media/` som standard. Med `FESTIVAL_CONFIG`, `QUESTIONS_CONFIG` og `MEDIA_DIR`
  kan de ligge hvor som helst, fx uden for projektet. Serveren genindlæser automatisk, når en fil ændres. Er der en
  fejl i filen, beholder den den gamle udgave og skriver fejlen i loggen. Festivaloplysningerne sendes aldrig til
  browseren før finalen.
- **GitHub Pages:** Siden henter `config/festival.json` og `config/questions.json` ved opstart, så et push med en
  rettet fil er nok. Eller peg på filer et helt andet sted:
  `https://rodiano.github.io/scene-what/?config=https://…/festival.json&questions=https://…/questions.json`.
  Det andet sted skal tillade hentning fra andre sider (CORS). Det gør fx rå filer på GitHub og Gist. En fejl i filen
  vises på forsiden.
- **Artifact-versionen:** Filerne bages ind, når den bygges. Musikfiler kan ikke komme med, så den bruger den
  indbyggede lyd.

Kør `npm run check` efter ændringer i kortet. Den tjekker, at alle startsteder kan nå scenen.

## Lyd og video på Mac, iPhone og Android

**Brug formater, som alle browsere kan afspille:**

| Til | Format | Bemærk |
|---|---|---|
| Musik (`background`, `finale`) | **MP3**, 128–192 kbps, 44,1 kHz | 320 kbps giver dobbelt så store filer uden hørbar forskel i telefoner. WAV virker, men er ca. 10 gange større. |
| Finalevideo | **MP4 med H.264-video og AAC-lyd** | Virker i Safari (Mac/iPhone), Chrome, Firefox og Android. Undgå WebM alene (Safari er usikker) og HEVC-.mov (virker ikke på Android/Chrome). Læg evt. både `finale-video.mp4` og `finale-video.webm` – spillet vælger den, browseren kan afspille. |

Konvertering med [ffmpeg](https://ffmpeg.org/) (gratis):

```bash
# musik → mp3 i 160 kbps
ffmpeg -i min-musik.wav -b:a 160k media/baggrund.mp3
# video → mp4 (H.264 + AAC), maks. 1280 px bred, klar til hurtig start på mobil
ffmpeg -i min-video.mov -c:v libx264 -preset slow -crf 23 -vf "scale='min(1280,iw)':-2" -c:a aac -b:a 160k -movflags +faststart media/finale-video.mp4
```

**Det tager spillet sig af:**
- Browsere (især på iPhone og Mac) tillader kun lyd efter et tryk. Spillet starter musikken ved første tryk og viser
  "🔊 Tryk på skærmen for at få lyd", hvis det bliver blokeret. Finalemusikken låses op i samme tryk, så den kan
  starte af sig selv i finalen.
- Vil browseren ikke starte finalevideoen med lyd, starter den uden lyd, og en stor "🔊 Tryk for lyd"-knap vises.
- iPhone: Lyden spiller også, når lydløs-knappen på siden er slået til (iOS 16.4 og nyere). På ældre iOS skal
  lydløs være slået fra.
- Efter skærmlås eller skift til en anden app startes lyden igen. Ellers beder spillet om et tryk.
- Er videoen i et format, browseren ikke kan afspille, eller er filen i stykker, vises bandet og finalemusikken i
  stedet.

**Sådan tjekker I en telefon eller Mac:** Åbn spillet med admin-nøglen (se nedenfor), tryk på 🛠️ og
**"🔊 Test lyd og video på denne enhed"**. Testen spiller et bip, baggrundsmusikken, finalemusikken og
finalevideoen et par sekunder hver og viser ✅/❌ for hver del med forklaring. Gør det på mindst én iPhone, én
Android-telefon og én Mac med Safari, før arrangementet.

Kendte begrænsninger: `<audio loop>` kan give en lille pause, når et nummer starter forfra – lav gerne
musikken, så den slutter et naturligt sted. YouTube-videoer kan på iPhone kræve et tryk på YouTubes egen
afspil-knap. Afstands-effekten (lyden fra scenen) kræver, at musikken ligger i `media/` på samme adresse som spillet.

## Admin / dev-rolle

Til test og afvikling kan en admin springe spørgsmål over og gå direkte til scenen.

1. Sæt en hemmelig nøgle på mindst 6 tegn: `adminKey` i `config/festival.json` eller miljøvariablen `ADMIN_KEY`
   (kun Node, går forud for filen). Tom nøgle = rollen er slået fra.
2. Åbn spillet med nøglen i adressen, fx `https://rodiano.github.io/scene-what/?admin=NØGLE`
   eller `http://localhost:3000/?admin=NØGLE`. Med en spil-kode: `…/?admin=NØGLE#K7QM2X` (Pages) eller
   `…/?admin=NØGLE&s=K7QM2X` (Node). Nøglen fjernes fra adresselinjen med det samme og huskes i fanen.

Som admin får man:
- **⏭ Spring over (admin)** i hvert spørgsmål. Ved Scenevagten også uden stempler.
- **🛠️-knappen** med
  - *Til festivalpladsen*: springer bommene på ens rute over og flytter en ind på pladsen.
  - *Direkte til scenen*: springer bomme, stempler og Scenevagten over og stiller en foran scenen.
  - *Start finalen for alle nu*: starter finalen for hele holdet uden at vente. Kræver to tryk.

### Se med som admin (uden at spille)

Med admin-nøglen i adressen kan man også joine et spil som tilskuer. Man tæller ikke med på holdet: man er ikke
med i holdreglen om stande, i plakatens fremskridt eller i "alle står foran scenen", og man fylder ikke en af de
6 pladser.

- **Sådan:** Åbn `…/?admin=NØGLE`, skriv spillets kode og tryk **👁️ Se med som admin**. Eller åbn holdets delte
  link med nøglen (`…/?admin=NØGLE#K7QM2X` på Pages) og tryk **👁️ Se med som admin – uden at spille med** på
  karaktervalget. Genindlæser man, fortsætter man som tilskuer.
- **🗺️ Overblik:** hele banen på én skærm, med alle spillere som tydelige mærker med navn (😴 når de sover,
  🆘 når de beder om hjælp). Ved siden af står holdlisten med, hvor hver spiller er, og hvilken post de er i gang med.
- **Følg en spiller:** tryk på navnet nederst, på figuren på kortet eller i holdlisten (på computer også ←/→,
  og O for overblik). Kameraet følger spilleren, og øverst står spillerens næste mål. Kortet viser
  - hvor spilleren er
  - hvilke bomme, stande og Scenevagten spilleren har klaret
  - **spørgsmålet, spilleren står ved lige nu, med svaret**, antal forkerte svar og brugte hints, så man kan hjælpe
    via 💬 eller 🆘
- **I 3D:** Mens man følger en spiller, starter 👀-knappen 3D. Kameraet drejer med den vej, spilleren går, og man
  kan selv kigge rundt ved at trække. Overblikket er altid 2D.
- **Chat, hjælp og finalen:** Man kan skrive i chatten, foreslå svar, når nogen beder om hjælp, og starte finalen
  for alle fra 🛠️. Selve finaleshowet og natten spilles ikke på tilskuerens skærm. Man får besked, når finalen
  starter, og kan se plakaten under 🎤.
- Holdet får en besked om, at admin ser med. Der kan højst være 4 tilskuere pr. spil (Node).

Holdet kan se 🛠️ ved admins navn. I Node-versionen tjekkes nøglen på serveren, og forkerte forsøg begrænses.
I Pages-versionen står nøglen i `config/festival.json`, som alle kan hente, så brug en nøgle, I ikke bruger
andre steder. Artifact-versionen har ingen adresselinje og derfor ingen admin-rolle.

## Miljøvariabler

| Variabel | Standard | Betydning |
|---|---|---|
| `PORT` | 3000 | HTTP-port |
| `MAX_PLAYERS` | 6 | Maks spillere pr. session |
| `STAMPS_REQUIRED` | 3 | Stempler der kræves før Scenevagten, når man spiller alene (maks 6). På hold kræves alle 6 stande |
| `SKIP_AFTER_WRONG` | 5 | Forkerte svar før "lad mig komme videre" (0 = aldrig) |
| `SESSION_TTL_HOURS` | 12 | Hvor længe en inaktiv session gemmes |
| `MAX_SESSIONS` | 500 | Maks samtidige sessioner |
| `FESTIVAL_CONFIG` | `config/festival.json` | Sti til festivalfilen |
| `QUESTIONS_CONFIG` | `config/questions.json` | Sti til spørgsmålsfilen |
| `MEDIA_DIR` | `media` | Mappe med musik, video og billeder (serveres på `/media/…`) |
| `ADMIN_KEY` | (fra festival.json) | Hemmelig nøgle til admin/dev-rollen |

## Hosting

- **Docker:** `docker build -t festivalspil . && docker run -p 3000:3000 -e MAX_PLAYERS=8 festivalspil`
- Spillet virker på alle hosts, der kan køre Node, fx Render, Fly.io, Railway eller en VPS.
  Kør **én** instans, fordi sessionerne ligger i hukommelsen.
- Bag en reverse proxy (nginx) skal buffering være slået fra for `/api/s/*/events` (Server-Sent Events).
- Brug HTTPS i produktion. Del-knappen og udklipsholderen på mobil kræver det.

## GitHub Pages (uden server)

Spillet kan også køre som en statisk side på GitHub Pages uden egen server. Spillerne forbindes
ad to veje på én gang, og man ser hinanden, så længe mindst én af dem virker:

1. **MQTT-relay:** Tilstanden sendes gennem en offentlig MQTT-broker over WebSocket
   (`wss://broker.hivemq.com:8884/mqtt`). Det går gennem de fleste firewalls.
2. **Peer-to-peer:** Browserne forbindes direkte via WebRTC med [PeerJS](https://peerjs.com/).

**QR-kode:** Tryk på koden øverst til venstre eller på 👥 for at vise en QR-kode, som andre i nærheden
kan scanne. Den åbner spillet direkte på karaktervalget med koden udfyldt. QR-koden vises også,
mens man laver sin figur. Delte links virker på samme måde.

- Workflowet `.github/workflows/pages.yml` bygger og udgiver siden ved hvert push til `main`.
- Første gang: Gå til **Settings → Pages** i repoet og vælg **Source: GitHub Actions**.
  Pages fra et privat repo kræver en betalt GitHub-plan.
- Del-knappen kopierer et link med koden, fx `https://<bruger>.github.io/scene-what/#K7QM2X`.
- Byg lokalt med `python3 artifact/build.py --pages _site`, og åbn `_site/index.html` via en lokal webserver.

Sådan virker peer-to-peer-delen: Spil-koden bestemmer et fast id. Den første spiller bliver "hub" og videresender
alles tilstand til de andre. Lukker hubben fanen, overtager en af de andre automatisk efter ca. 10 sekunder.
Hver spiller husker sit eget fremskridt i browserfanen. En genindlæsning fortsætter som samme spiller,
mens en ny fane eller en anden enhed med samme kode bliver en ny spiller.

Prikken ved 👥 viser forbindelsen: 🟢 forbundet, 🟡 forbinder, ⚪ spiller alene. Tryk på 👥 for at se
detaljer, fx `MQTT ✓, P2P ✗ (network)`.

Begrænsninger i version 1:
- **Spørgsmål og svar ligger i sidens kildekode.** Brug Node-versionen, hvis svarene skal være skjult.
- Begge veje bruger gratis offentlige tjenester (HiveMQ's offentlige MQTT-broker og PeerJS' server).
  De er åbne for alle, så spillets tilstand kan i princippet læses af andre, der kender koden.
  Man kan bruge egne servere med `?mqtt=wss://min.broker.dk/mqtt` og
  `?peerhost=min.server.dk&peerport=443&peerpath=/`. `?mqtt=off` slår MQTT fra.
- Holdet ser kun de spillere, der har siden åben lige nu.

Filer: `artifact/mqtt-room.js` (MQTT og samling af de to veje), `artifact/peer-room.js`
(peer-to-peer), `artifact/engine.js` (spillogik i browseren) og `artifact/build.py` (bygger både
artifact- og Pages-versionen). Tredjepartskode i `artifact/vendor/` (PeerJS 1.5.4 og MQTT.js 5.10.1)
og `public/vendor/qrcode.js` (qrcode-generator 1.4.4) er alle under MIT-licens.

## Teknik

- `server.js`: Node `http`, real-time via Server-Sent Events og POST-kald. Ingen afhængigheder.
- `public/game.js`: Canvas-rendering, tåge (fog of war), touch-joystick, modaler og lyd via WebAudio.
- `public/game3d.js`: 3D-visning med Babylon.js (`?3d=1`). Spillets logik bliver i `game.js`; 3D-laget tegner kun.
- Spillerens fremskridt holdes på serveren. Genindlæser man siden, fortsætter man, hvor man slap
  (gemt pr. fane).
