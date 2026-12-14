/* Geography: the capital of every country, and the regions, provinces, cities, rivers, lakes and mountains of Italy.
 * Every answer is read from the tables below; a name that is not in them gets no answer.
 * Sources: ISTAT, administrative units at 21 February 2026, resident population at 1 January 2026 (estimate) and
 * municipal areas at 31 December 2021; capitals cross-checked between Wikidata and the mledoze/countries dataset;
 * rivers, lakes and mountains from the Italian Wikipedia, city coordinates from Wikidata, December 2026. */
(function (root) {
  var FT = root.FabTools || (typeof module !== 'undefined' && module.exports);
  if (!FT || !FT.register) return;

  /* country: code|preposition|name|capital|note (">" names the largest city when it is often taken for the capital)|other names|other seats */
  /* region: name|preposition|main city|km2|people. province: code|name|region|type|people. city: name|province|people|* = provincial capital|latitude|longitude */
  var W = (
    "AF|dell'|Afghanistan|Kabul|||#AL|dell'|Albania|Tirana|||#DZ|dell'|Algeria|Algeri|||#AD|di|Andorra|Andorra la Vella|||#AO|dell'|Angola|Luanda|||#AG|di|Antigua e Barbuda|Saint John's|||#" +
    "SA|dell'|Arabia Saudita|Riad|||riyadh#AR|dell'|Argentina|Buenos Aires|||#AM|dell'|Armenia|Erevan|||yerevan#AU|dell'|Australia|Canberra|||#AT|dell'|Austria|Vienna|||#AZ|dell'|Azerbaigian|Baku||azerbaijan,azerbaigian|#" +
    "BS|delle|Bahamas|Nassau|||#BH|del|Bahrein|Manama||bahrain|#BD|del|Bangladesh|Dacca||bangla desh|dhaka#BB|di|Barbados|Bridgetown|||#BE|del|Belgio|Bruxelles|||brussel#BZ|del|Belize|Belmopan|||#" +
    "BJ|del|Benin|Porto-Novo|La capitale del Benin è **Porto-Novo**, ma il governo sta a **Cotonou**.||cotonou#BT|del|Bhutan|Thimphu|||#BY|della|Bielorussia|Minsk||belarus|#BO|della|Bolivia|Sucre|La capitale della Bolivia è **Sucre** per la costituzione, ma governo e parlamento stanno a **La Paz**.||la paz#BA|della|Bosnia ed Erzegovina|Sarajevo|||#BW|del|Botswana|Gaborone|||#" +
    "BR|del|Brasile|Brasilia|>San Paolo||#BN|del|Brunei|Bandar Seri Begawan|||#BG|della|Bulgaria|Sofia|||#BF|del|Burkina Faso|Ouagadougou|||#BI|del|Burundi|Gitega|La capitale del Burundi è **Gitega**. La città principale è Bujumbura, capitale fino al 2019.||#KH|della|Cambogia|Phnom Penh|||#" +
    "CM|del|Camerun|Yaoundé|||#CA|del|Canada|Ottawa|||#CV|di|Capo Verde|Praia||cabo verde|#TD|del|Ciad|N'Djamena|||#CL|del|Cile|Santiago|||santiago del cile#CN|della|Cina|Pechino||cina popolare|beijing#" +
    "CY|di|Cipro|Nicosia|||#VA|della|Città del Vaticano|Città del Vaticano|La Città del Vaticano è una **città-stato**: coincide con la propria capitale.|vaticano,santa sede|#CO|della|Colombia|Bogotà|||#KM|delle|Comore|Moroni|||#KP|della|Corea del Nord|Pyongyang|||#KR|della|Corea del Sud|Seul|||seoul#" +
    "CI|della|Costa d'Avorio|Yamoussoukro|La capitale della Costa d'Avorio è **Yamoussoukro**, ma la città principale e gran parte degli uffici del governo sono ad **Abidjan**.||abidjan#CR|della|Costa Rica|San José|||#HR|della|Croazia|Zagabria|||#CU|di|Cuba|L'Avana|||avana#DK|della|Danimarca|Copenaghen|||copenhagen#DM|della|Dominica|Roseau|||#" +
    "EC|dell'|Ecuador|Quito|||#EG|dell'|Egitto|Il Cairo|||cairo#SV|di|El Salvador|San Salvador|||#AE|degli|Emirati Arabi Uniti|Abu Dhabi||emirati,emirati arabi,eau|#ER|dell'|Eritrea|Asmara|||#EE|dell'|Estonia|Tallinn|||#" +
    "SZ|dell'|Eswatini|Mbabane|L'Eswatini ha due capitali: **Mbabane** per l'amministrazione e **Lobamba** per il re e il parlamento.|swaziland|lobamba#ET|dell'|Etiopia|Addis Abeba|||#FJ|delle|Figi|Suva||fiji|#PH|delle|Filippine|Manila|||#FI|della|Finlandia|Helsinki|||#FR|della|Francia|Parigi|||#" +
    "GA|del|Gabon|Libreville|||#GM|del|Gambia|Banjul|||#GE|della|Georgia|Tbilisi|||#DE|della|Germania|Berlino|||#GH|del|Ghana|Accra|||#JM|della|Giamaica|Kingston|||#" +
    "JP|del|Giappone|Tokyo|||#DJ|di|Gibuti|Gibuti|||#JO|della|Giordania|Amman|||#GR|della|Grecia|Atene|||#GD|di|Grenada|Saint George's|||#GT|del|Guatemala|Città del Guatemala|||#" +
    "GN|della|Guinea|Conakry|||#GQ|della|Guinea Equatoriale|Ciudad de la Paz|La capitale della Guinea Equatoriale è **Ciudad de la Paz**, per decreto del gennaio 2026. Prima era Malabo, e il trasferimento delle istituzioni avviene per fasi.||#GW|della|Guinea-Bissau|Bissau||guinea bissau|#GY|della|Guyana|Georgetown|||#HT|di|Haiti|Port-au-Prince|||#HN|del|Honduras|Tegucigalpa|||#" +
    "IN|dell'|India|Nuova Delhi|||new delhi,delhi#ID|dell'|Indonesia|Giacarta|La capitale dell'Indonesia è **Giacarta**. Il governo costruisce una nuova città, **Nusantara**, ma il passaggio non è ancora avvenuto (dicembre 2026).||jakarta#IR|dell'|Iran|Teheran|||#IQ|dell'|Iraq|Baghdad||irak|#IE|dell'|Irlanda|Dublino|||#IS|dell'|Islanda|Reykjavik|||#" +
    "MH|delle|Isole Marshall|Majuro|||#SB|delle|Isole Salomone|Honiara|||#IL|di|Israele|Gerusalemme|Israele dichiara capitale **Gerusalemme**, ma gran parte della comunità internazionale non la riconosce come tale e tiene le ambasciate a Tel Aviv.||#IT|dell'|Italia|Roma|||#KZ|del|Kazakistan|Astana|>Almaty||nur-sultan#KE|del|Kenya|Nairobi||kenia|#" +
    "KG|del|Kirghizistan|Bishkek||kirghisia,kirgizstan,kirghizistan|#KI|di|Kiribati|Tarawa Sud|||#XK|del|Kosovo|Pristina|Il Kosovo ha dichiarato l'indipendenza dalla Serbia nel 2008 e ha per capitale **Pristina**. Molti Stati lo riconoscono, Italia compresa; la Serbia e altri no.||prishtina#KW|del|Kuwait|Città del Kuwait|||al kuwait,kuwait city#LA|del|Laos|Vientiane|||#LS|del|Lesotho|Maseru|||#" +
    "LV|della|Lettonia|Riga|||#LB|del|Libano|Beirut|||#LR|della|Liberia|Monrovia|||#LY|della|Libia|Tripoli|||#LI|del|Liechtenstein|Vaduz|||#LT|della|Lituania|Vilnius|||#" +
    "LU|del|Lussemburgo|Lussemburgo|||citta di lussemburgo#MK|della|Macedonia del Nord|Skopje||macedonia|#MG|del|Madagascar|Antananarivo|||#MW|del|Malawi|Lilongwe|||#MY|della|Malaysia|Kuala Lumpur|La capitale della Malaysia è **Kuala Lumpur**. Gli uffici del governo stanno a **Putrajaya**.|malesia|#MV|delle|Maldive|Malé|||#" +
    "ML|del|Mali|Bamako|||#MT|di|Malta|La Valletta|||valletta#MA|del|Marocco|Rabat|>Casablanca||#MR|della|Mauritania|Nouakchott|||#MU|di|Mauritius|Port Louis||maurizio|#MX|del|Messico|Città del Messico|||#" +
    "FM|della|Micronesia|Palikir||stati federati di micronesia|#MD|della|Moldavia|Chișinău||moldova|#MN|della|Mongolia|Ulan Bator|||#ME|del|Montenegro|Podgorica|||#MZ|del|Mozambico|Maputo|||#MM|del|Myanmar|Naypyidaw|>Yangon|birmania|#" +
    "NA|della|Namibia|Windhoek|||#NR|di|Nauru|Yaren|Nauru non ha una capitale ufficiale: il governo sta nel distretto di **Yaren**.||#NP|del|Nepal|Katmandu|||#NI|del|Nicaragua|Managua|||#NE|del|Niger|Niamey|||#NG|della|Nigeria|Abuja|>Lagos||#" +
    "NO|della|Norvegia|Oslo|||#NZ|della|Nuova Zelanda|Wellington|>Auckland||#OM|dell'|Oman|Mascate|||#NL|dei|Paesi Bassi|Amsterdam|La capitale dei Paesi Bassi è **Amsterdam**, ma governo e parlamento stanno all'**Aia**.|olanda|l'aia,aia#PK|del|Pakistan|Islamabad|>Karachi||#PW|di|Palau|Ngerulmud|||#" +
    "PS|della|Palestina|Gerusalemme Est|Lo Stato di Palestina dichiara capitale **Gerusalemme Est**, che è sotto il controllo di Israele; il governo ha sede a **Ramallah**. Non tutti gli Stati riconoscono la Palestina.|stato di palestina|ramallah,gerusalemme#PA|di|Panama|Città di Panama|||panama city#PG|della|Papua Nuova Guinea|Port Moresby|||#PY|del|Paraguay|Asunción|||#PE|del|Perù|Lima|||#PL|della|Polonia|Varsavia|||#" +
    "PT|del|Portogallo|Lisbona|||#MC|del|Principato di Monaco|Monaco|Il Principato di Monaco è una **città-stato**: coincide con la propria capitale.|monaco,principato di monaco,montecarlo|#QA|del|Qatar|Doha|||#GB|del|Regno Unito|Londra||gran bretagna,uk|#CZ|della|Repubblica Ceca|Praga||cechia|#CF|della|Repubblica Centrafricana|Bangui|||#" +
    "CG|della|Repubblica del Congo|Brazzaville||congo brazzaville|#CD|della|Repubblica Democratica del Congo|Kinshasa||congo kinshasa,rdc,congo democratico,repubblica democratica del congo|#DO|della|Repubblica Dominicana|Santo Domingo|||#RO|della|Romania|Bucarest|||#RW|del|Ruanda|Kigali|||#RU|della|Russia|Mosca|||#" +
    "KN|di|Saint Kitts e Nevis|Basseterre|||#LC|di|Saint Lucia|Castries||santa lucia|#VC|di|Saint Vincent e Grenadine|Kingstown|||#WS|di|Samoa|Apia|||#SM|di|San Marino|San Marino|||#ST|di|São Tomé e Príncipe|São Tomé||sao tome|#" +
    "SN|del|Senegal|Dakar|||#RS|della|Serbia|Belgrado|||#SC|delle|Seychelles|Victoria|||#SL|della|Sierra Leone|Freetown|||#SG|di|Singapore|Singapore|Singapore è una **città-stato**: coincide con la propria capitale.||#SY|della|Siria|Damasco|||#" +
    "SK|della|Slovacchia|Bratislava||repubblica slovacca|#SI|della|Slovenia|Lubiana|||#SO|della|Somalia|Mogadiscio|||#ES|della|Spagna|Madrid|||#LK|dello|Sri Lanka|Sri Jayawardenapura Kotte|La capitale dello Sri Lanka è **Sri Jayawardenapura Kotte**, sede del parlamento. **Colombo**, lì accanto, è la città principale.|sri-lanka|colombo,kotte#US|degli|Stati Uniti|Washington||usa,stati uniti d'america,america,u.s.a|washington dc,washington d.c#" +
    "ZA|del|Sudafrica|Pretoria|Il Sudafrica ha **tre capitali**: **Pretoria** per il governo, **Città del Capo** per il parlamento e **Bloemfontein** per la giustizia.|sud africa|citta del capo,bloemfontein#SD|del|Sudan|Khartum|||#SS|del|Sudan del Sud|Giuba|||#SR|del|Suriname|Paramaribo|||#SE|della|Svezia|Stoccolma|||#CH|della|Svizzera|Berna|La capitale della Svizzera è di fatto **Berna**: la legge la chiama \"città federale\". La città più popolosa è Zurigo.||#" +
    "TJ|del|Tagikistan|Dushanbe||tajikistan|#TW|di|Taiwan|Taipei|Il governo di Taiwan ha sede a **Taipei**. Taiwan si governa da sola, ma la maggior parte degli Stati non la riconosce come Stato e la Cina la considera una propria provincia.||#TZ|della|Tanzania|Dodoma|La capitale della Tanzania è **Dodoma**. La città più popolosa è Dar es Salaam.||#TH|della|Thailandia|Bangkok||tailandia|#TL|di|Timor Est|Dili||timor orientale|#TG|del|Togo|Lomé|||#" +
    "TO|di|Tonga|Nukuʻalofa|||nuku'alofa#TT|di|Trinidad e Tobago|Port of Spain|||#TN|della|Tunisia|Tunisi|||#TR|della|Turchia|Ankara|>Istanbul||#TM|del|Turkmenistan|Ashgabat|||#TV|di|Tuvalu|Funafuti|||#" +
    "UA|dell'|Ucraina|Kiev|||kyiv#UG|dell'|Uganda|Kampala|||#HU|dell'|Ungheria|Budapest|||#UY|dell'|Uruguay|Montevideo|||#UZ|dell'|Uzbekistan|Tashkent|||#VU|di|Vanuatu|Port Vila|||#" +
    "VE|del|Venezuela|Caracas|||#VN|del|Vietnam|Hanoi|>Ho Chi Minh||#YE|dello|Yemen|Sana'a|La capitale dello Yemen è **Sana'a** per la costituzione, ma è in mano agli Huthi: il governo riconosciuto a livello internazionale ha sede ad **Aden**.||sanaa,aden#ZM|dello|Zambia|Lusaka|||#ZW|dello|Zimbabwe|Harare|||").split('#');
  var R = (
    "Piemonte|del|Torino|25387|4255006#Valle d'Aosta|della|Aosta|3261|122554#Lombardia|della|Milano|23863|10065694#Trentino-Alto Adige|del|Trento|13605|1090818#Veneto|del|Venezia|18355|4857460#Friuli-Venezia Giulia|del|Trieste|7933|1193496#" +
    "Liguria|della|Genova|5418|1511988#Emilia-Romagna|dell'|Bologna|22502|4477009#Toscana|della|Firenze|22990|3659222#Umbria|dell'|Perugia|8464|850627#Marche|delle|Ancona|9346|1479832#Lazio|del|Roma|17239|5709444#" +
    "Abruzzo|dell'|L'Aquila|10832|1267222#Molise|del|Campobasso|4461|285940#Campania|della|Napoli|13676|5568703#Puglia|della|Bari|19543|3865277#Basilicata|della|Potenza|10073|525281#Calabria|della|Catanzaro|15219|1827571#" +
    "Sicilia|della|Palermo|25835|4775194#Sardegna|della|Cagliari|24109|1554490").split('#');
  var P = (
    "TO|Torino|0|3|2204779#VC|Vercelli|0|1|166166#NO|Novara|0|1|365930#CN|Cuneo|0|1|582109#AT|Asti|0|1|207059#AL|Alessandria|0|1|408063#" +
    "AO|Valle d'Aosta|1|1|122554#IM|Imperia|6|1|209848#SV|Savona|6|1|266910#GE|Genova|6|3|820691#SP|La Spezia|6|1|214539#VA|Varese|2|1|884801#" +
    "CO|Como|2|1|598562#SO|Sondrio|2|1|179268#MI|Milano|2|3|3253111#BG|Bergamo|2|1|1119233#BS|Brescia|2|1|1271759#PV|Pavia|2|1|546023#" +
    "CR|Cremona|2|1|355134#MN|Mantova|2|1|408715#BZ|Bolzano|3|2|542134#TN|Trento|3|2|548684#VR|Verona|4|1|930842#VI|Vicenza|4|1|855212#" +
    "BL|Belluno|4|1|197265#TV|Treviso|4|1|878341#VE|Venezia|4|3|834077#PD|Padova|4|1|934540#RO|Rovigo|4|1|227183#UD|Udine|5|5|515825#" +
    "GO|Gorizia|5|5|138717#TS|Trieste|5|5|227840#PC|Piacenza|7|1|287745#PR|Parma|7|1|457509#RE|Reggio nell'Emilia|7|1|532157#MO|Modena|7|1|711502#" +
    "BO|Bologna|7|3|1024290#FE|Ferrara|7|1|340482#RA|Ravenna|7|1|387743#FC|Forlì-Cesena|7|1|394337#PU|Pesaro e Urbino|10|1|349556#AN|Ancona|10|1|461613#" +
    "MC|Macerata|10|1|301689#AP|Ascoli Piceno|10|1|200202#MS|Massa-Carrara|8|1|186637#LU|Lucca|8|1|379957#PT|Pistoia|8|1|290867#FI|Firenze|8|3|988494#" +
    "LI|Livorno|8|1|324893#PI|Pisa|8|1|419588#AR|Arezzo|8|1|333269#SI|Siena|8|1|259502#GR|Grosseto|8|1|214863#PG|Perugia|9|1|635988#" +
    "TR|Terni|9|1|214639#VT|Viterbo|11|1|307812#RI|Rieti|11|1|149335#RM|Roma|11|3|4224901#LT|Latina|11|1|567130#FR|Frosinone|11|1|460266#" +
    "CE|Caserta|14|1|909493#BN|Benevento|14|1|257968#NA|Napoli|14|3|2954847#AV|Avellino|14|1|393093#SA|Salerno|14|1|1053302#AQ|L'Aquila|12|1|286765#" +
    "TE|Teramo|12|1|299835#PE|Pescara|12|1|311563#CH|Chieti|12|1|369059#CB|Campobasso|13|1|207723#FG|Foggia|15|1|587785#BA|Bari|15|3|1218073#" +
    "TA|Taranto|15|1|547928#BR|Brindisi|15|1|373631#LE|Lecce|15|1|761927#PZ|Potenza|16|1|337527#MT|Matera|16|1|187754#CS|Cosenza|17|1|667134#" +
    "CZ|Catanzaro|17|1|338160#RC|Reggio Calabria|17|3|510590#TP|Trapani|18|4|410602#PA|Palermo|18|3|1195307#ME|Messina|18|3|594074#AG|Agrigento|18|4|407041#" +
    "CL|Caltanissetta|18|4|243501#EN|Enna|18|4|151525#CT|Catania|18|3|1067550#RG|Ragusa|18|4|323144#SR|Siracusa|18|4|382450#PN|Pordenone|5|5|311114#" +
    "IS|Isernia|13|1|78217#BI|Biella|0|1|168223#LC|Lecco|2|1|334211#LO|Lodi|2|1|231481#RN|Rimini|7|1|341244#PO|Prato|8|1|261152#" +
    "KR|Crotone|17|1|161765#VV|Vibo Valentia|17|1|149922#VB|Verbano-Cusio-Ossola|0|1|152677#MB|Monza e Brianza|2|1|883396#FM|Fermo|10|1|166772#BT|Barletta-Andria-Trani|15|1|375933#" +
    "SS|Sassari|19|3|311128#OT|Gallura Nord-Est Sardegna|19|1|159460#NU|Nuoro|19|1|142241#OR|Oristano|19|1|146785#OG|Ogliastra|19|1|53722#VS|Medio Campidano|19|1|89155#" +
    "CA|Cagliari|19|3|534219#CI|Sulcis Iglesiente|19|1|117780").split('#');
  var C = (
    "Roma|RM|2745062|*|41.89|12.48#Milano|MI|1362863|*|45.47|9.19#Napoli|NA|905050|*|40.84|14.25#Torino|TO|855654|*|45.08|7.68#Palermo|PA|626273|*|38.12|13.36#Genova|GE|566247|*|44.41|8.93#" +
    "Bologna|BO|391473|*|44.49|11.34#Firenze|FI|361625|*|43.77|11.25#Bari|BA|316248|*|41.13|16.87#Catania|CT|296984|*|37.50|15.09#Verona|VR|255139|*|45.44|10.99#Venezia|VE|249385|*|45.44|12.33#" +
    "Messina|ME|216458|*|38.19|15.55#Padova|PD|208202|*|45.41|11.87#Brescia|BS|201342|*|45.54|10.22#Parma|PR|199450|*|44.80|10.33#Trieste|TS|198622|*|45.65|13.77#Prato|PO|198327|*|43.88|11.10#" +
    "Taranto|TA|185112|*|40.47|17.24#Modena|MO|184361|*|44.65|10.93#Reggio Emilia|RE|172921|*|44.70|10.63#Reggio Calabria|RC|167925|*|38.11|15.65#Perugia|PG|162384|*|43.11|12.39#Ravenna|RA|156475|*|44.42|12.20#" +
    "Livorno|LI|152451|*|43.55|10.32#Rimini|RN|150774|*|44.06|12.57#Cagliari|CA|145981|*|39.22|9.12#Foggia|FG|145078|*|41.46|15.55#Ferrara|FE|129048|*|44.84|11.62#Latina|LT|127450|*|41.47|12.90#" +
    "Salerno|SA|125323|*|40.68|14.76#Giugliano in Campania|NA|125018||40.93|14.20#Monza|MB|123672|*|45.58|9.27#Bergamo|BG|120629|*|45.70|9.67#Sassari|SS|120231|*|40.73|8.56#Trento|TN|119359|*|46.07|11.12#" +
    "Pescara|PE|118487|*|42.46|14.21#Forlì|FC|118053|*|44.22|12.04#Siracusa|SR|115515|*|37.07|15.29#Vicenza|VI|110741|*|45.55|11.55#Bolzano|BZ|106901|*|46.50|11.35#Terni|TR|106272|*|42.56|12.65#" +
    "Piacenza|PC|103737|*|45.05|9.70#Novara|NO|103238|*|45.45|8.62#Ancona|AN|100151|*|43.62|13.52#Udine|UD|98501|*|46.07|13.23#Andria|BT|96520|*|41.23|16.31#Arezzo|AR|96506|*|43.46|11.88#" +
    "Cesena|FC|95620|*|44.13|12.23#Pesaro|PU|95270|*|43.91|12.91#Lecce|LE|94387|*|40.35|18.17#Alessandria|AL|93409|*|44.91|8.62#La Spezia|SP|92610|*|44.11|9.83#Barletta|BT|92067|*|41.32|16.28#" +
    "Pisa|PI|90146|*|43.72|10.40#Guidonia Montecelio|RM|89420||42.00|12.73#Pistoia|PT|89094|*|43.93|10.92#Lucca|LU|88464|*|43.85|10.52#Treviso|TV|86113|*|45.67|12.25#Busto Arsizio|VA|84595||45.61|8.85#" +
    "Fiumicino|RM|83415||41.77|12.23#Como|CO|83035|*|45.81|9.09#Catanzaro|CZ|82708|*|38.91|16.59#Grosseto|GR|81275|*|42.77|11.11#Brindisi|BR|81181|*|40.64|17.95#Marsala|TP|79521||37.80|12.43#" +
    "Varese|VA|79100|*|45.82|8.83#Sesto San Giovanni|MI|78850||45.53|9.23#Torre del Greco|NA|78839||40.79|14.40#Cinisello Balsamo|MI|75154||45.55|9.22#Aprilia|LT|74697||41.58|12.65#Pozzuoli|NA|74665||40.82|14.12#" +
    "Corigliano-Rossano|CS|74403||39.58|16.58#Ragusa|RG|74122|*|36.92|14.73#Carpi|MO|74041||44.78|10.88#Asti|AT|73604|*|44.90|8.21#Casoria|NA|73257||40.90|14.30#Caserta|CE|72757|*|41.07|14.33#" +
    "Pavia|PV|71811|*|45.19|9.15#Cremona|CR|71093|*|45.13|10.02#L'Aquila|AQ|70803|*|42.35|13.39#Altamura|BA|70336||40.82|16.55#Gela|CL|70109||37.07|14.25#Imola|BO|69702||44.35|11.71#" +
    "Quartu Sant'Elena|CA|67869||39.24|9.18#Lamezia Terme|CZ|67005||38.97|16.30#Viterbo|VT|66767|*|42.42|12.11#Vittoria|RG|66329||36.95|14.53#Massa|MS|65547|*|44.03|10.13#Pomezia|RM|64970||41.67|12.50#" +
    "Vigevano|PV|63480||45.32|8.87#Cosenza|CS|63449|*|39.30|16.25#Potenza|PZ|63403|*|40.63|15.80#Castellammare di Stabia|NA|61937||40.69|14.48#Olbia|OT|61739|*|40.92|9.50#Afragola|NA|61581||40.92|14.32#" +
    "Legnano|MI|60980||45.60|8.91#Viareggio|LU|60680||43.87|10.25#Anzio|RM|60063||41.45|12.63#Fano|PU|59871||43.84|13.01#Carrara|MS|59723|*|44.08|10.10#Matera|MT|59368|*|40.67|16.60#" +
    "Faenza|RA|58750||44.29|11.88#Acerra|NA|58585||40.95|14.37#Savona|SV|58421|*|44.31|8.48#Crotone|KR|58136|*|39.08|17.12#Caltanissetta|CL|57922|*|37.49|14.06#Marano di Napoli|NA|57631||40.90|14.19#" +
    "Molfetta|BA|57016||41.20|16.60#Cerignola|FG|56711||41.27|15.90#Cuneo|CN|55747|*|44.38|7.55#Moncalieri|TO|55442||45.00|7.68#Benevento|BN|55330|*|41.13|14.78#Tivoli|RM|55321||41.97|12.80#" +
    "Foligno|PG|55262||42.96|12.70#Agrigento|AG|55118|*|37.31|13.57#Trani|BT|54731|*|41.27|16.42#Trapani|TP|54636|*|38.02|12.52#Modica|RG|53622||36.87|14.76#Montesilvano|PE|53557||42.51|14.14#" +
    "Bisceglie|BT|53242||41.24|16.50#Siena|SI|53180|*|43.32|11.33#Sanremo|IM|53157||43.82|7.78#Bagheria|PA|53152||38.08|13.50#Velletri|RM|53048||41.67|12.78#Gallarate|VA|53023||45.66|8.79#" +
    "Manfredonia|FG|53015||41.63|15.92#Bitonto|BA|52868||41.11|16.69#Pordenone|PN|52744|*|45.96|12.66#Avellino|AV|51819|*|40.92|14.79#Teramo|TE|51400|*|42.66|13.70#Ardea|RM|51374||41.62|12.55#" +
    "Civitavecchia|RM|51359||42.10|11.80#Portici|NA|51213||40.82|14.34#Rho|MI|51000||45.53|9.03#Acireale|CT|50528||37.61|15.17#Mantova|MN|50215|*|45.16|10.79#Mazara del Vallo|TP|50070||37.65|12.59#" +
    "Rovigo|RO|49994|*|45.08|11.79#Empoli|FI|49526||43.72|10.95#Battipaglia|SA|49504||40.62|14.98#Cava de' Tirreni|SA|49330||40.70|14.71#Sesto Fiorentino|FI|49237||43.83|11.20#Ercolano|NA|49179||40.81|14.35#" +
    "Scandicci|FI|49135||43.75|11.19#Aversa|CE|48860||40.97|14.21#San Severo|FG|48807||41.70|15.38#Misterbianco|CT|48620||37.52|15.01#Chieti|CH|48368|*|42.35|14.17#Nettuno|RM|48111||41.47|12.67#" +
    "Paderno Dugnano|MI|47938||45.57|9.17#Monopoli|BA|47657||40.95|17.30#Collegno|TO|47590||45.08|7.57#Scafati|SA|47574||40.75|14.53#Campi Bisenzio|FI|47435||43.83|11.13#Campobasso|CB|47399|*|41.56|14.67#" +
    "Lecco|LC|47326|*|45.85|9.39#Cologno Monzese|MI|47179||45.53|9.28#San Benedetto del Tronto|AP|46976||42.94|13.88#Chioggia|VE|46951||45.22|12.28#Corato|BA|46845||41.15|16.40#Lissone|MB|46792||45.62|9.25#" +
    "Martina Franca|TA|46753||40.70|17.33#Capannori|LU|46739||43.88|10.57#Marino|RM|46667||41.77|12.67#Casalnuovo di Napoli|NA|46663||40.92|14.35#Rivoli|TO|46551||45.07|7.52#Vercelli|VC|46391|*|45.33|8.42#" +
    "Nichelino|TO|45680||45.00|7.65#Lodi|LO|45643|*|45.32|9.50#Settimo Torinese|TO|45566||45.13|7.77#Seregno|MB|45240||45.65|9.20#Ascoli Piceno|AP|45193|*|42.85|13.58#Terracina|LT|45055||41.28|13.25#" +
    "Rieti|RI|44866|*|42.40|12.86#Cascina|PI|44816||43.68|10.50#Alcamo|TP|44661||37.97|12.97#Paternò|CT|44502||37.57|14.90#Senigallia|AN|43808||43.71|13.22#Biella|BI|43356|*|45.57|8.05#" +
    "Nocera Inferiore|SA|43291||40.75|14.63#Frosinone|FR|42836|*|41.63|13.35#Imperia|IM|42594|*|43.89|8.03#Bassano del Grappa|VI|42279||45.77|11.73#San Donà di Piave|VE|42261||45.63|12.56#Gravina in Puglia|BA|41990||40.82|16.42#" +
    "Civitanova Marche|MC|41929||43.31|13.73#Desio|MB|41872||45.62|9.22#Alghero|SS|41765||40.56|8.31#Rozzano|MI|41724||45.38|9.15#Merano|BZ|41658||46.67|11.16#San Giorgio a Cremano|NA|41585||40.83|14.33#" +
    "Quarto|NA|41531||40.88|14.13#Avezzano|AQ|41238||42.03|13.43#Monterotondo|RM|41185||42.05|12.62#Carini|PA|41134||38.13|13.18#Sassuolo|MO|41123||44.55|10.79#Ladispoli|RM|40968||41.95|12.07#" +
    "Vasto|CH|40920||42.11|14.71#Macerata|MC|40689|*|43.30|13.45#Rovereto|TN|40513||45.88|11.03#Cantù|CO|40451||45.73|9.13#Fondi|LT|40310||41.35|13.42#San Giuliano Milanese|MI|40227||45.40|9.28#" +
    "Voghera|PV|40220||44.99|9.01#Cesano Maderno|MB|40177||45.63|9.15#Barcellona Pozzo di Gotto|ME|39756||38.15|15.22#Albano Laziale|RM|39706||41.73|12.67#Pomigliano d'Arco|NA|39607||40.92|14.40#Torre Annunziata|NA|39496||40.76|14.44#" +
    "Jesi|AN|39430||43.52|13.25#Schio|VI|38989||45.71|11.36#Ciampino|RM|38913||41.80|12.60#Monreale|PA|38844||38.08|13.29#Saronno|VA|38812||45.63|9.04#Fasano|BR|38747||40.83|17.37#" +
    "Sciacca|AG|38387||37.51|13.09#Cerveteri|RM|38206||42.01|12.11#Marcianise|CE|38044||41.03|14.30#Città di Castello|PG|37847||43.46|12.24#Pioltello|MI|37709||45.50|9.33#Eboli|SA|37656||40.62|15.06#" +
    "Mira|VE|37465||45.44|12.13#Segrate|MI|37194||45.49|9.30#Rende|CS|36893||39.33|16.18#Formia|LT|36775||41.26|13.61#Bollate|MI|36754||45.55|9.12#Maddaloni|CE|36538||41.03|14.38#" +
    "Grugliasco|TO|36410||45.07|7.58#Cisterna di Latina|LT|36255||41.59|12.83#Melito di Napoli|NA|36156||40.92|14.23#Modugno|BA|35993||41.08|16.78#Caivano|NA|35886||40.95|14.30#Spoleto|PG|35875||42.73|12.74#" +
    "Limbiate|MB|35865||45.60|9.13#Fermo|FM|35853|*|43.16|13.72#Cento|FE|35836||44.73|11.28#Chieri|TO|35822||45.01|7.82#Mugnano di Napoli|NA|35506||40.91|14.21#Belluno|BL|35499|*|46.14|12.22#" +
    "Brugherio|MB|35471||45.55|9.30#Pinerolo|TO|35436||44.89|7.33#Caltagirone|CT|35373||37.23|14.52#Casalecchio di Reno|BO|35359||44.48|11.28#Pagani|SA|35117||40.74|14.62#Cernusco sul Naviglio|MI|34840||45.52|9.33#" +
    "Corsico|MI|34811||45.43|9.12#Osimo|AN|34780||43.49|13.48#Cassino|FR|34760||41.49|13.83#Augusta|SR|34697||37.23|15.22#Conegliano|TV|34675||45.89|12.30#Formigine|MO|34496||44.57|10.85#" +
    "Riccione|RN|34367||44.00|12.65#Angri|SA|34353||40.74|14.57#Francavilla Fontana|BR|34352||40.53|17.59#Canicattì|AG|34249||37.36|13.85#Licata|AG|34203||37.11|13.95#Crema|CR|34147||45.37|9.68#" +
    "Nola|NA|34064||40.93|14.53#Lanciano|CH|33843||42.23|14.39#Gorizia|GO|33679|*|45.94|13.62#Castelfranco Emilia|MO|33625||44.60|11.05#Adrano|CT|33506||37.66|14.84#Castelfranco Veneto|TV|33241||45.67|11.93#" +
    "Somma Vesuviana|NA|33225||40.87|14.44#Aosta|AO|33127|*|45.74|7.32#San Lazzaro di Savena|BO|32950||44.47|11.40#Abbiategrasso|MI|32793||45.40|8.92#Fonte Nuova|RM|32787||42.00|12.62#Villafranca di Verona|VR|32785||45.35|10.85#" +
    "Nuoro|NU|32718|*|40.32|9.33#Sant'Antimo|NA|32516||40.94|14.24#Casale Monferrato|AL|32461||45.13|8.46#Piombino|LI|32374||42.93|10.52#Valsamoggia|BO|32258||44.51|11.10#San Donato Milanese|MI|32210||45.42|9.27#" +
    "Lugo|RA|32128||44.42|11.92#Mascalucia|CT|32124||37.57|15.05#Santa Maria Capua Vetere|CE|32055||41.08|14.25#Venaria Reale|TO|31886||45.12|7.63#Massafra|TA|31766||40.58|17.12#Camaiore|LU|31763||43.93|10.30#" +
    "Termoli|CB|31754||42.00|14.99#Arzano|NA|31613||40.92|14.27#Treviglio|BG|31604||45.52|9.59#Villaricca|NA|31482||40.92|14.20#Castel Volturno|CE|31230||41.05|13.92#Favara|AG|31167||37.32|13.66#" +
    "Montebelluna|TV|31144||45.78|12.04#Alba|CN|30985||44.69|8.03#Sarno|SA|30937||40.82|14.62#Partinico|PA|30929||38.05|13.12#San Giuliano Terme|PI|30867||43.76|10.44#Nardò|LE|30784||40.18|18.03#" +
    "Monfalcone|GO|30767||45.80|13.53#Vibo Valentia|VV|30753|*|38.68|16.10#Avola|SR|30683||36.92|15.13#San Giuseppe Vesuviano|NA|30550||40.83|14.50#Comiso|RG|30437||36.95|14.60#Lucera|FG|30335||41.50|15.33#" +
    "Gubbio|PG|30190||43.35|12.58#Rosignano Marittimo|LI|30103||43.40|10.47#Pontedera|PI|30028||43.66|10.63#Oristano|OR|29888|*|39.91|8.59#Verbania|VB|29825|*|45.92|8.55#Carbonia|CI|25353|*|39.17|8.52#" +
    "Enna|EN|24884|*|37.57|14.27#Iglesias|CI|24409|*|39.31|8.54#Sondrio|SO|21495|*|46.17|9.87#Isernia|IS|20491|*|41.60|14.24#Urbino|PU|13868|*|43.73|12.64#Tempio Pausania|OT|12878|*|40.90|9.10#" +
    "Villacidro|VS|12878|*|39.46|8.74#Tortolì|OG|10994|*|39.93|9.65#Sanluri|VS|7996|*|39.56|8.90#Lanusei|OG|4881|*|39.88|9.54").split('#');
  function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`ʻ]/g, "'").replace(/\s+/g, ' ').trim(); }
  function key(s) { return norm(s).replace(/[-']/g, ' ').replace(/\s+/g, ' '); }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function hit(label, answer) { return { kind: 'geo', label: label, answer: answer, lang: 'it', suggest: [] }; }
  function join(l) { return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1]; }
  function of(prep, n) { return prep + (/'$/.test(prep) ? '' : ' ') + n; }
  function art(o) { return of({ di: '', del: 'il', dello: 'lo', della: 'la', "dell'": "l'", dei: 'i', degli: 'gli', delle: 'le' }[o.prep], o.name).trim(); }
  function to(prep) { return prep.replace(/^de/, 'ne').replace(/^di$/, 'a'); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  var land = {}, seat = {}, region = {}, prov = {}, sign = {}, city = {}, regs, provs;
  W.forEach(function (l) {
    var f = l.split('|'), c = { id: f[0], prep: f[1], name: f[2], cap: f[3], note: f[4] };
    [c.name].concat(f[5] ? f[5].split(',') : []).forEach(function (n) { land[key(n)] = c; });
    [c.cap].concat(f[6] ? f[6].split(',') : []).forEach(function (n) { (seat[key(n)] = seat[key(n)] || []).push(c); });
  });
  regs = R.map(function (l) { var f = l.split('|'), r = { name: f[0], prep: f[1], cap: f[2], km: +f[3], pop: +f[4], prov: [] }; region[key(r.name)] = r; return r; });
  region.friuli = region['friuli venezia giulia']; region.trentino = region['alto adige'] = region['trentino alto adige']; region.emilia = region['emilia romagna'];
  provs = P.map(function (l) { var f = l.split('|'), p = { sig: f[0], name: f[1], reg: regs[+f[2]], type: f[3], pop: +f[4], caps: [] }; prov[key(p.name)] = p; sign[p.sig.toLowerCase()] = p; p.reg.prov.push(p); return p; });
  C.forEach(function (l) { var f = l.split('|'), c = { name: f[0], prov: sign[f[1].toLowerCase()], pop: +f[2], lat: +f[4], lon: +f[5] }; city[key(c.name)] = c; if (f[3]) { c.main = true; c.prov.caps.push(c.name); } });
  regs.forEach(function (r) { r.prov.sort(function (a, b) { return a.name.localeCompare(b.name, 'it'); }); });
  var TWO = { congo: ['repubblica del congo', 'repubblica democratica del congo'], corea: ['corea del sud', 'corea del nord'] };
  // ground.json already tells more about these: the plain question is left to it.
  var TOLD = ['francia', 'australia', 'canada', 'giappone', 'spagna', 'germania', 'regno unito', 'stati uniti'];
  var IT = { km: regs.reduce(function (a, r) { return a + r.km; }, 0), pop: regs.reduce(function (a, r) { return a + r.pop; }, 0) };
  var WHEN = ' (stima ISTAT al 1° gennaio 2026)';

  function find(map, name) { var k = key(name); return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; }
  FT.geoCity = function (name) { return find(city, name); }; // 68-astro.js reads the position from here
  function capital(c) {
    if (c.note && c.note.charAt(0) !== '>') return c.note;
    return 'La capitale ' + of(c.prep, c.name) + ' è **' + c.cap + '**' + (c.note ? ', non ' + c.note.slice(1) + ', che è la città più popolosa' : '') + '.';
  }
  function where(c) { // a city, with its province and region
    var p = c.prov, r = p.reg;
    if (r.name === "Valle d'Aosta") return '**' + c.name + '** è in **Valle d\'Aosta**, di cui è il capoluogo.';
    return '**' + c.name + '** è ' + (r.prep === 'delle' ? 'nelle' : 'in') + ' **' + r.name + '**' + (r.cap === c.name ? ', di cui è il capoluogo' : c.main ? (p.caps.length > 1 ? ', capoluogo della provincia ' + pOf(p) + ' insieme a ' + join(p.caps.filter(function (n) { return n !== c.name; })) : ', capoluogo di provincia') : ', in provincia ' + pOf(p)) + '. Sigla: ' + p.sig + '.';
  }
  function pOf(p) { return /^Valle/.test(p.name) ? "della Valle d'Aosta" : /^(?:Medio|Sulcis|Verbano|Sud)/.test(p.name) ? 'del ' + p.name : /^(?:Ogliastra)/.test(p.name) ? "dell'" + p.name : /^Gallura/.test(p.name) ? 'della ' + p.name : 'di ' + p.name; }
  function list(r) { return r.prov.map(function (p) { return '- ' + p.name + ' (' + p.sig + ')'; }).join('\n'); }
  function size(r) { return num(r.km) + ' km²'; }

  var FIUMI = { po: ['Po', 652, 'Piemonte, Lombardia, Emilia-Romagna e Veneto'], adige: ['Adige', 410, 'Trentino-Alto Adige e Veneto'], tevere: ['Tevere', 405, 'Emilia-Romagna, Toscana, Umbria e Lazio'], adda: ['Adda', 313, 'Lombardia'], oglio: ['Oglio', 280, 'Lombardia'], tanaro: ['Tanaro', 276, 'Piemonte e Liguria'], ticino: ['Ticino', 248, 'Svizzera, Piemonte e Lombardia'], arno: ['Arno', 241, 'Toscana'], piave: ['Piave', 231, 'Veneto e Friuli-Venezia Giulia'], reno: ['Reno', 212, 'Toscana ed Emilia-Romagna'] };
  var LAGHI = { 'di garda': ['Lago di Garda', '370', 'Lombardia, Veneto e Trentino-Alto Adige'], maggiore: ['Lago Maggiore', '212', 'Piemonte, Lombardia e Svizzera'], 'di como': ['Lago di Como', '146', 'Lombardia'], trasimeno: ['Lago Trasimeno', '128', 'Umbria'], 'di bolsena': ['Lago di Bolsena', '113', 'Lazio'], "d'iseo": ["Lago d'Iseo", '65', 'Lombardia'] };
  var MONTI = { 'monte bianco': ['Il Monte Bianco', '4.807', 'è la vetta più alta delle Alpi. La cima è di ghiaccio, quindi la misura cambia di qualche metro da un anno all\'altro'], 'monte rosa': ['Il Monte Rosa', '4.634', 'con la Punta Dufour, che è in Svizzera'], cervino: ['Il Cervino', '4.478', 'al confine tra Italia e Svizzera'], 'gran paradiso': ['Il Gran Paradiso', '4.061', 'è la montagna più alta che sta tutta in Italia'], etna: ["L'Etna", '3.400', 'è il vulcano attivo più alto d\'Europa. L\'altezza cambia con le eruzioni'], monviso: ['Il Monviso', '3.841', 'è in Piemonte, e da lì nasce il Po'], marmolada: ['La Marmolada', '3.343', 'è la cima più alta delle Dolomiti'], 'gran sasso': ['Il Gran Sasso', '2.912', 'con il Corno Grande, la cima più alta degli Appennini'], vesuvio: ['Il Vesuvio', '1.281', 'è un vulcano quiescente, e l\'ultima eruzione è del 1944'] };
  var ISOLE = { eolie: ['Eolie', 'Lipari, Salina, Vulcano, Stromboli, Filicudi, Alicudi e Panarea', 'Sicilia'], egadi: ['Egadi', 'Favignana, Marettimo e Levanzo', 'Sicilia'], pelagie: ['Pelagie', 'Lampedusa, Linosa e Lampione', 'Sicilia'], tremiti: ['Tremiti', 'San Domino, San Nicola, Capraia, Cretaccio e Pianosa', 'Puglia'], pontine: ['Pontine', 'Ponza, Ventotene, Palmarola, Zannone, Gavi e Santo Stefano', 'Lazio'], ponziane: ['Pontine', 'Ponza, Ventotene, Palmarola, Zannone, Gavi e Santo Stefano', 'Lazio'] };
  function rows(o, unit, n) { return Object.keys(o).slice(0, n).map(function (k) { return '- **' + o[k][0] + '**: ' + o[k][1] + ' ' + unit + ' (' + o[k][2] + ')'; }).join('\n'); }
  var DI = "(?:di |del |dello |della |dei |degli |delle |dell' ?|d' ?)", ITA = "(?:in italia|d'italia|italian[aeio]|dell'italia|l'italia)";
  var PHYS = [
    [/^(?:con (?:quali|che|quanti) (?:stati|paesi|nazioni) confina l'italia|(?:stati|paesi)(?: che)? (?:confinanti con|confinano con) l'italia|confini d(?:ell')?'?italia)$/, 'Sei Stati', "L'Italia confina con **sei Stati**:\n\n- Francia, Svizzera, Austria e Slovenia lungo le Alpi\n- San Marino e Città del Vaticano, che stanno dentro il territorio italiano"],
    ['fiume piu lungo ' + ITA, 'Po', function () { return 'Il fiume più lungo d\'Italia è il **Po**, `652 km`: nasce dal Monviso, in Piemonte, e sfocia nell\'Adriatico. Poi vengono:\n\n' + rows(FIUMI, 'km', 5).split('\n').slice(1).join('\n'); }],
    ['(?:(?:principali |maggiori )?fiumi(?: principali| maggiori| piu lunghi)? ' + ITA + '|(?:principali |maggiori )?fiumi italiani(?: principali| maggiori| piu lunghi)?)', 'Fiumi', function () { return 'I fiumi italiani più lunghi:\n\n' + rows(FIUMI, 'km', 10); }],
    ['lago piu (?:grande|esteso) ' + ITA, 'Garda', 'Il lago più grande d\'Italia è il **lago di Garda**, `370 km²`, fra Lombardia, Veneto e Trentino-Alto Adige. Il più profondo è invece il lago di Como, oltre `400 metri`.'],
    ['lago piu profondo ' + ITA, 'Como', 'Il lago più profondo d\'Italia è il **lago di Como**, oltre `400 metri`. Il più grande è invece il lago di Garda.'],
    ['(?:(?:principali |maggiori )?laghi(?: principali| maggiori| piu grandi)? ' + ITA + '|(?:principali |maggiori )?laghi italiani(?: principali| maggiori| piu grandi)?)', 'Laghi', function () { return 'I laghi italiani più grandi:\n\n' + rows(LAGHI, 'km²', 6); }],
    ['(?:monte|montagna|vetta|cima) piu alt[oa] ' + ITA, 'Monte Bianco', 'La vetta più alta d\'Italia è il **Monte Bianco**, circa `4.807 metri`, al confine con la Francia. La più alta che sta tutta in Italia è il **Gran Paradiso**, `4.061 metri`.'],
    ['isola piu grande ' + ITA, 'Sicilia', 'L\'isola più grande d\'Italia è la **Sicilia**, che è anche la più grande del Mediterraneo. Poi viene la Sardegna, e terza, molto più piccola, l\'isola d\'Elba.'],
    ['mari ' + ITA + '|(?:quali |che )?mari (?:che )?bagnano l\'italia', 'Mari', 'L\'Italia è bagnata dal **Mediterraneo**, che lungo le coste prende nomi diversi:\n\n- Mar Ligure a nord-ovest\n- Mar Tirreno a ovest\n- Mar Ionio a sud\n- Mar Adriatico a est\n- Mare di Sardegna e Canale di Sicilia attorno alle isole'],
    ['vulcani (?:attivi )?' + ITA + '(?: attivi)?', 'Vulcani', 'In Italia **Etna** e **Stromboli** eruttano spesso. Altri sono quiescenti, cioè fermi oggi ma con eruzioni negli ultimi 10.000 anni:\n\n- Vesuvio, Campi Flegrei e Ischia, in Campania\n- Vulcano, Lipari e Pantelleria, in Sicilia\n- Colli Albani, nel Lazio'],
    ['regione piu (?:grande|estesa|vasta) ' + ITA, 'Sicilia', function () { var s = regs.slice().sort(function (a, b) { return b.km - a.km; }); return 'La regione più grande d\'Italia è la **' + s[0].name + '**, ' + size(s[0]) + ', seguita da ' + s[1].name + ' (' + size(s[1]) + ') e ' + s[2].name + ' (' + size(s[2]) + ').'; }],
    ['regione piu piccola ' + ITA, "Valle d'Aosta", function () { var s = regs.slice().sort(function (a, b) { return a.km - b.km; }); return 'La regione più piccola d\'Italia è la **' + s[0].name + '**, ' + size(s[0]) + '. È anche la meno popolosa, con ' + num(s[0].pop) + ' abitanti' + WHEN + '.'; }],
    ['regione (?:piu popolosa|con piu abitanti) ' + ITA, 'Lombardia', function () { var s = regs.slice().sort(function (a, b) { return b.pop - a.pop; }); return 'La regione più popolosa d\'Italia è la **' + s[0].name + '**, ' + num(s[0].pop) + ' abitanti' + WHEN + '. Seguono ' + s[1].name + ' e ' + s[2].name + '.'; }],
    ['citta (?:piu (?:grandi|popolose)|con piu abitanti) ' + ITA, 'Città', function () { return 'Le città italiane più popolose' + WHEN + ':\n\n' + C.slice(0, 10).map(function (l) { var f = l.split('|'); return '- **' + f[0] + '**: ' + num(+f[2]); }).join('\n'); }],
    ['regioni (?:italiane )?a statuto speciale(?: ' + ITA + ')?', 'Cinque', 'Le regioni a statuto speciale sono **cinque**: Friuli-Venezia Giulia, Sardegna, Sicilia, Trentino-Alto Adige e Valle d\'Aosta. Le altre quindici sono a statuto ordinario.'],
    ['(?:quante (?:sono le )?regioni(?: ha| ci sono| sono)? ' + ITA + '|quante sono le regioni|(?:elenco |lista )?(?:delle )?regioni ' + ITA + '(?: e (?:i )?(?:loro )?capoluoghi)?|regioni e capoluoghi(?: ' + ITA + ')?|capoluoghi (?:di regione|delle regioni)(?: ' + ITA + ')?)', '20 regioni', function () { return 'L\'Italia ha **20 regioni**. Con i loro capoluoghi:\n\n' + regs.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'it'); }).map(function (r) { return '- **' + r.name + '**: ' + r.cap; }).join('\n'); }],
    ['quant[ei] (?:sono le )?(?:province|provincie)(?: (?:ha|ci sono|sono))?(?: ' + ITA + ')?', '110', function () { var m = provs.filter(function (p) { return p.type === '3'; }).length; return 'L\'Italia ha **' + provs.length + ' tra province e città metropolitane**: le città metropolitane sono ' + m + '. È l\'elenco ISTAT del 2026, che comprende le nuove province della Sardegna.'; }]
  ].map(function (r) { return [typeof r[0] === 'string' ? new RegExp('^(?:' + r[0] + ')$') : r[0], r[1], r[2]]; });

  FT.register({
    id: 'geo',
    category: 'knowledge',
    mode: 'airgap',
    priority: 92,
    detect: function (t) {
      var s = norm(String(t || '')).replace(/[?!.\s]+$/, ''), m, o, c, r, p;
      if (s.length < 6 || s.length > 90) return null;
      s = s.replace(/^(?:(?:mi (?:sai )?(?:dici|dire)|dimmi|sai(?: dirmi)?|e|ma|scusa|ciao),? )+/, '').replace(/^(?:qual(?:e)?(?:'? e'?| sono)|qual'e'?|quali sono|chi e|cos'e|elencami|elenca) (?:(?:il |lo |la |i |gli |le |l')(?=\S))?/, '').replace(/^(?:la|il|le|i|gli) (?=capital|capoluog|fium|lag|mont|vett|cim|isol|region|provinc|sigla|targa|popolazion|citta|mari|vulcan|principal|maggior|superfici)/, '');

      /* capitals */
      if ((m = s.match(new RegExp('^(?:capitale|capoluogo) (?:attuale )?' + DI + '?(?:lo stato ' + DI + '?|paese |regione )?(.+)$')))) {
        var isCap = /^capitale/.test(s);
        if ((r = find(region, m[1])) && !(isCap && land[key(m[1])])) return hit(r.cap, 'Il capoluogo ' + of(r.prep, r.name) + ' è **' + r.cap + '**.');
        if (!isCap) return (p = find(prov, m[1].replace(new RegExp('^(?:la )?provincia ' + DI), ''))) ? hit(join(p.caps), p.caps.length > 1 ? 'La provincia ' + pOf(p) + ' ha ' + (p.caps.length === 2 ? 'due' : 'tre') + ' capoluoghi: **' + join(p.caps) + '**.' : 'Il capoluogo della provincia ' + pOf(p) + ' è **' + p.caps[0] + '**.') : null;
        if (TWO[m[1]]) return hit(TWO[m[1]].map(function (n) { return land[n].cap; }).join(' / '), TWO[m[1]].map(function (n) { return capital(land[n]); }).join('\n\n'));
        c = find(land, m[1]);
        return c && !(TOLD.indexOf(key(m[1])) !== -1) ? hit(c.cap, capital(c)) : null;
      }
      if ((m = s.match(/^(.+) capitale$/)) && (c = find(land, m[1]))) return hit(c.cap, capital(c));
      if ((m = s.match(/^(?:di (?:che|quale) (?:stato|paese|nazione)|di cosa) e (?:la )?capitale (.+)$/)) || (m = s.match(/^(.+?) e (?:la )?capitale di (?:(?:che|quale) (?:stato|paese|nazione)|cosa|che cosa)$/))) {
        if (!(o = find(seat, m[1]))) return null;
        if (o.length > 1 || (o[0].note && o[0].note.charAt(0) !== '>')) return hit(join(o.map(function (x) { return x.name; })), o.map(capital).join('\n\n'));
        return hit(o[0].name, '**' + o[0].cap + '** è la capitale ' + of(o[0].prep, o[0].name) + '.');
      }
      if ((m = s.match(new RegExp('^(.+?) e (?:la )?capitale ' + DI + '(.+)$'))) && (c = find(land, m[2]))) {
        if (c.note && c.note.charAt(0) !== '>') return hit(c.cap, capital(c));
        return hit(key(m[1]) === key(c.cap) ? 'Sì' : 'No', (key(m[1]) === key(c.cap) ? '**Sì**. ' : '**No**. ') + capital(c));
      }

      /* Italy: regions, provinces, cities */
      if ((m = s.match(/^(?:in (?:che|quale) (?:regione|provincia)(?: italiana)?(?: (?:si trova|e|sta))?|dove si trova|dov'e) (?:la citta di )?(.+)$/)) || (m = s.match(/^(.+?) (?:in che|in quale|che|di che) (?:regione|provincia)(?: e| si trova)?$/))) {
        if ((c = find(city, m[1]))) return hit(/provincia/.test(s) ? c.prov.name : c.prov.reg.name, where(c));
        if ((p = find(prov, m[1]))) return hit(p.reg.name, 'La provincia ' + pOf(p) + ' è in **' + p.reg.name + '**.');
        return null;
      }
      if ((m = s.match(new RegExp('^(?:quant[ei] (?:sono le )?)?(?:province|provincie)(?: (?:ci sono|ha))? (?:(?:in |nel |nello |nella |nelle |il |la |le |l\' ?)|' + DI + ')?(.+)$'))) && (r = find(region, m[1]))) {
        if (r.prov.length === 1) return hit('Nessuna', 'La Valle d\'Aosta **non ha province**: le loro funzioni le svolge la regione. La sigla è AO.');
        return hit(String(r.prov.length), cap(art(r)) + (r.prep === 'delle' ? ' hanno' : ' ha') + ' **' + r.prov.length + ' tra province e città metropolitane**:\n\n' + list(r));
      }
      if ((m = s.match(new RegExp('^(?:sigla|targa)(?: automobilistica)? (?:' + DI + '?provincia )?' + DI + '(.+)$')))) {
        p = find(prov, m[1]) || ((c = find(city, m[1])) && c.prov);
        return p ? hit(p.sig, 'La sigla della provincia ' + pOf(p) + ' è **' + p.sig + '**.') : null;
      }
      if ((m = s.match(/^(?:(?:che|quale|a (?:che|quale)) (?:provincia|citta) (?:e|ha (?:la )?(?:sigla|targa)|corrisponde(?: alla)?(?: sigla| targa)?) |(?:targa|provincia) )([a-z]{2})$/)) && sign[m[1]]) { p = sign[m[1]]; return hit(p.name, '**' + p.sig + '** è la sigla della provincia ' + pOf(p) + ', in ' + p.reg.name + '.'); }
      if ((m = s.match(new RegExp('^(?:quant(?:i|a) (?:abitanti|persone|gente) (?:ha|ci sono (?:a|in)|vive (?:a|in)|vivono (?:a|in|nel|nella|nelle)|fa) |(?:numero (?:di )?)?abitanti (?:a |in )?|popolazione )' + DI + '?(?:(?:la |il |le |l\' ?)(?:citta di )?)?(.+)$')))) {
        if (m[1] === 'italia') return hit(num(IT.pop), 'L\'Italia ha **' + num(IT.pop) + ' abitanti**' + WHEN + '.');
        if ((m = [m[0], m[1].replace(/^provincia di /, 'provincia:')]) && /^provincia:/.test(m[1])) return (p = find(prov, m[1].slice(10))) ? hit(num(p.pop), 'La provincia ' + pOf(p) + ' ha **' + num(p.pop) + ' abitanti**' + WHEN + '.') : null;
        if ((c = find(city, m[1]))) return hit(num(c.pop), '**' + c.name + '** ha **' + num(c.pop) + ' abitanti**' + WHEN + '. È il numero del solo comune, senza i centri vicini.');
        if ((r = find(region, m[1]))) return hit(num(r.pop), cap(art(r)) + (r.prep === 'delle' ? ' hanno' : ' ha') + ' **' + num(r.pop) + ' abitanti**' + WHEN + '.');
        return null;
      }
      if ((m = s.match(new RegExp('^(?:quanto (?:e|sono) (?:grand[ei]|estes[ae])|superficie|estensione) ' + DI + '?(?:il |la |le |l\' ?)?(.+)$')))) {
        if (m[1] === 'italia') return hit(num(IT.km) + ' km²', 'L\'Italia misura circa **' + num(IT.km) + ' km²**, isole comprese (ISTAT).');
        if ((r = find(region, m[1]))) return hit(size(r), cap(art(r)) + (r.prep === 'delle' ? ' misurano' : ' misura') + ' **' + size(r) + '** (ISTAT): ' + String(Math.round(r.km / IT.km * 1000) / 10).replace('.', ',') + '% del territorio italiano.');
        if (/^lago /.test(m[1]) && Object.prototype.hasOwnProperty.call(LAGHI, m[1].slice(5)) && (o = LAGHI[m[1].slice(5)])) return hit(o[1] + ' km²', 'Il **' + o[0].replace('L', 'l') + '** misura circa **' + o[1] + ' km²** (' + o[2] + ').');
        return null;
      }

      /* rivers, lakes, mountains, islands */
      if ((m = s.match(/^(?:quanto e lung[oa]|lunghezza)(?: del| dell'| della)? (?:il |l'|la )?(?:fiume )?(.+)$/)) && Object.prototype.hasOwnProperty.call(FIUMI, m[1])) { o = FIUMI[m[1]]; return hit(o[1] + ' km', (/^[AO]/.test(o[0]) ? "L'" : 'Il ') + '**' + o[0] + '** è lungo **' + o[1] + ' km** (' + o[2] + ').'); }
      if ((m = s.match(/^(?:quanto e alt[oa]|altezza)(?: del| dell'| della)? ?(?:il |l'|la )?(.+)$/)) && Object.prototype.hasOwnProperty.call(MONTI, m[1])) { o = MONTI[m[1]]; return hit(o[1] + ' m', '**' + o[0] + '** è alt' + (/^La /.test(o[0]) ? 'a' : 'o') + ' circa **' + o[1] + ' metri**' + (/^(?:con|al) /.test(o[2]) ? ', ' : ': ') + o[2] + '.'); }
      if ((m = s.match(/^(?:(?:quante|quali|elenco|nomi)(?: sono| delle)?(?: le)? )?(?:isole )?(eolie|egadi|pelagie|tremiti|pontine|ponziane)(?: quali sono| quante sono)?$/))) { o = ISOLE[m[1]]; return hit('Isole ' + o[0], 'Le isole principali delle **' + o[0] + '** sono ' + o[1] + '. Fanno parte ' + (o[2] === 'Lazio' ? 'del Lazio' : 'della ' + o[2]) + '.'); }
      for (var i = 0; i < PHYS.length; i++) if (PHYS[i][0].test(s)) return hit(PHYS[i][1], typeof PHYS[i][2] === 'function' ? PHYS[i][2]() : PHYS[i][2]);
      return null;
    }
  });
})(typeof self !== 'undefined' ? self : this);
