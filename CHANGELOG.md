# Historia zmian

Wszystkie istotne zmiany StageWire są dokumentowane w tym pliku. Format wzorowany na [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersjonowanie [SemVer](https://semver.org/lang/pl/).

## [Niewydane]

### Dodano

- obciążenia faz (ADR-070, menu ☰ „Obciążenia faz…”): faza i prąd znamionowy gniazd rozdzielnic, limit wejścia, obciążenie L1/L2/L3 gniazd i rozdzielnic (także podrzędnych i przez przelotki zasilania) ze stanem ok, blisko limitu, przekroczenie; liczy wspólny silnik StageCalc `greencrew_calc` przypięty w `vendor/greencrew-calc` i sprawdzany wspólnymi wektorami testowymi; urządzenia bez poboru wymienione jako „bez danych”; eksport obwodów `greencrew-circuits/1` dla GC Measurements; kontrakt i mapowanie w `docs/mvp/CALC-CONTRACT.md`,
- MVR i GDTF (ADR-071, menu ☰ „MVR i GDTF…”): import plików `.gdtf` do katalogu (producent, model, waga, moc, wymiary, złącza DMX, zasilania i sieci, tryby DMX z liczbą kanałów; pominięte elementy w raporcie), adres DMX urządzenia (universe, adres, tryb) z kontrolą kolizji (V-063, V-064, V-065), eksport sceny MVR (położenie, obrót, plik i tryb GDTF, adres, FixtureID) i import MVR (aktualizacja tych samych urządzeń po UUID, nowe oprawy z pasujących definicji, raport elementów nieobsługiwanych); `cli gdtf`, `cli mvr export|info`; mapowanie w `docs/mvp/MVR-GDTF-MAPPING.md`,
- podgląd mobilny: jeden plik HTML do odczytu projektu na telefonie bez sieci i bez instalacji (menu ☰ „Podgląd mobilny (HTML)…”, `cli mobile`): lista i karty kabli z wyszukiwaniem, urządzenia z lokalizacją, schemat, skaner etykiet QR (aparat albo zdjęcie etykiety; kod z innego projektu daje komunikat); projekt synchronizacji statusów w `docs/mvp/MOBILE-SYNC.md`,
- dokumentacja montażowa (ADR-069): status prac przy kablach i urządzeniach (przygotowany, ułożony, podłączony, oznaczony, przetestowany), ekipy, stan zwrotu sprzętu; raporty kart kabli i urządzeń, patchlisty, packlisty oraz demontażu i zwrotu z filtrem po piętrze, sali, strefie i ekipie, w CSV i PDF (menu ☰ „Dokumentacja montażowa…”); format projektu 1.3.0-draft z migracją,
- rewizje projektu: porównanie z inną wersją pliku (menu ☰ „Porównaj z plikiem…”, `cli diff <stary> <nowy> [--csv] [--pdf]`) po stałych ID: urządzenia, lokalizacje, połączenia („Urządzenie:Port → Urządzenie:Port”), kable, trasy, racki, szafy, definicje, sale i piętra; starsze wersje formatu migrowane przed porównaniem; raport CSV i PDF,
- Rack Designer: kolizje głębokości przód/tył i urządzenia głębsze niż rack (V-061; brak danych = „nie da się ocenić”, V-062), bilans masy, poboru i ciepła (BTU/h) z liczbą urządzeń bez danych, zaślepki wolnych U i akcesoria w zestawieniu (BOM, CSV), duplikowanie racka z zawartością (połączenia zewnętrzne nie są kopiowane, potwierdzenie przed wykonaniem), elewacja przodu i tyłu w skali 1:1 z etykietą na drzwi (PDF),
- trasy kablowe (ADR-068): rodzaj trasy (koryto, rura, najazd, kratownica, zejście), zapas montażowy na trasie, przekrój użytkowy i dopuszczalne wypełnienie z oceną zapełnienia (brak danych ≠ 0%, ostrzeżenie V-060), poziom pięter w długościach między piętrami, średnica kabla, długość geometryczna i dobrana w liście kabli i CSV; format projektu 1.2.0-draft z migracją,
- szablony systemów: zapis zaznaczonych urządzeń z połączeniami, kablami (bez numerów), definicjami i układem jako szablon, porty graniczne dla połączeń spoza zaznaczenia; wstawienie z nowymi ID jako jeden krok cofania, definicje brakujące w projekcie dołączane z szablonu; biblioteka szablonów w programie (Menu → Szablony systemów…), eksport i import plików `stagewire-template/1`,
- kody QR na etykietach kabli (`stagewire:<projekt>/<kabel>`, lokalne identyfikatory, bez serwera i danych osobowych; moduł ≥ 0,4 mm, bok kodu 18–24 mm), kolumna QR w CSV etykiet, arkusze Avery L7160 (21 × 63,5 × 38,1 mm) i L7165 (8 × 99,1 × 67,7 mm); nowy projekt dostaje unikalny identyfikator,
- kreator patch paneli: 19″/10″ (1–4 U) i wymiar własny, złącza serii D (XLR, DMX, etherCON, BNC, powerCON, opticalCON, speakON), keystone RJ45/HDMI, BNC przelotowe i własne wycięcia; porty przód i tył z przelotką (gotowe dla Signal Trace), automatyczne rozmieszczenie z kontrolą kolizji i przekroczeń, podgląd płyty, zapis w „Moje urządzenia” (ponowna edycja = nowa wersja, przyjmowana przez aktualizację z biblioteki), rysunek wykonawczy PDF w skali 1:1 z tabelą otworów i DXF,
- Signal Trace: tor sygnału od wybranego portu przez kable, patch panele, multicore i stageboxy (połączenia wewnętrzne definicji), z rozgałęzieniami, routingiem warunkowym (`switched`), loop-through, wykrywaniem cykli i przerw; urządzenie bez połączeń wewnętrznych kończy tor stanem „dalszy tor nieznany” (opcja: prowadź dalej jako założenie/konwersja); suma długości kabli z liczbą odcinków bez długości; podświetlenie na schemacie i planie (Esc wyłącza); `cli trace`,
- biblioteka urządzeń: karta urządzenia w przeglądarce pokazuje pochodzenie danych (rodzaj źródła, dokument, adres, data sprawdzenia, dane wygenerowane, uwagi), licencję i autora pakietu oraz zmiany bieżącej wersji; kreator urządzenia ma „Typowe porty” dla kategorii i „Kopiuj porty z urządzenia”; pakiety mogą mieć historię zmian `changelog`, a `cli packs diff` sprawdza, czy numer wersji i changelog pasują do zmian (#15),
- biblioteka urządzeń: pięć nowych pakietów wbudowanych z rzeczywistym sprzętem (audio: Behringer X32 COMPACT i S16, Shure SM58 i ULXD4, Radial J48, Audinate AVIO, QSC K12.2; wideo: Panasonic AW-UE70, Decimator MD-HX; oświetlenie: ENTTEC ODE Mk3, Martin MAC Aura XB; sieć: NETGEAR GSM4212P, Luminex GigaCore 10i, Ubiquiti U6+; zasilanie: APC SMT1500RMI2UC), dane z kart katalogowych oznaczone jako niezweryfikowane; nowe wpisy słownika (AES50, ULTRANET, ADAT/TOSLINK, RF, synchronizacja wideo, USB Mini-B, Mini-DIN 8); lista docelowych modeli `docs/mvp/LIBRARY-COVERAGE.md` i instrukcja „Jak dodać urządzenie do biblioteki” w CONTRIBUTING; pakiet „Moje urządzenia” zawsze pierwszy w filtrze pakietów (#15),
- Replace Device: „Zamień urządzenie…” w panelu urządzenia zamienia model (z biblioteki albo z projektu) z zachowaniem ID instancji, nazwy, sali, miejsca na planie i schemacie; propozycja mapowania portów (ta sama nazwa, kolejność w grupie identycznych portów, jedyny zgodny port), niejednoznaczne porty są oznaczone do wyboru; podgląd skutków: zachowane połączenia (te same ID, kable, numery i długości), połączenia do usunięcia wymagające potwierdzenia, pojemność portów, kolizja lub brak danych w racku i na szynie DIN, głębokość, typy kabli; jeden krok cofania (#8),
- etykiety kabli do druku: dwie etykiety na kabel (koniec A i B) z numerem, oboma końcami (urządzenie, port, sala), typem, sygnałem i długością; PDF na arkusze A4 (24 × 70 × 37 mm, 14 × 99,1 × 38,1 mm) i CSV dla drukarek etykiet; zakres: cały projekt albo zaznaczone bloki; kable bez numeru zgłaszane z „Ponumeruj brakujące”; także `cli report labels` (#6),
- Bulk Patch: łączenie zakresu portów jednego urządzenia z zakresem portów drugiego (mapowanie 1:1 z przesunięciem numeracji), podgląd par z konfliktami (zajęte porty, niezgodny sygnał, złącze lub kierunek, koniec zakresu), zajęte porty nigdy nie są nadpisywane; cała operacja to jeden krok cofania (#5),
- piętra i sale bez obrysu, przypisanie urządzeń, racków i szaf do sali bez stawiania na planie, jedna lokalizacja obiektu i ostrzeżenie V-053; format projektu 1.1.0-draft z migracją (ADR-067),
- plan sali w skali: wiele sal, obrys, scena, widownia, schody, podkład (PDF, DXF, obraz), poziom podłogi sali, blokowanie obiektów,
- umieszczanie urządzeń i racków na wybranej sali przez przeciąganie z listy,
- urządzenia z rzeczywistymi portami, pakiety `stagewire-pack/1`, walidacja pakietów,
- przeglądarka biblioteki z filtrami (kategoria, producent, wejścia, wyjścia, wiarygodność, pakiet), kreator własnego urządzenia, eksport i import pojedynczych urządzeń,
- schemat blokowy z grupami w ramkach, automatycznym porządkowaniem i kolorami kabli według sygnału,
- racki oraz szafy i rozdzielnice na szynę DIN (rzędy szyn, moduły 17,5 mm, przewody, terminale, bilans modułów i poboru), widok 3D z trasami kabli, przejścia między salami,
- eksport PDF planu (numeracja i spis elementów), schematu, racków i szaf; wariant kolorowy z legendą kabli; lista kabli,
- menu ☰ (plik, eksporty, ustawienia, O programie), okno ustawień z własnymi kolorami kabli,
- zapis atomowy, kopie robocze `.autosave`, migracje formatu,
- instalator NSIS i wersja przenośna dla Windows (niepodpisane),
- budowanie rozdzielnicy i racka wprost z katalogu po lewej: przeciąganie pozycji na wskazane miejsce szyny lub U, filtr „tylko pasujące do widoku” (DIN / rack), skrót G w widokach szafy i racka,
- wspólne tokeny GreenCrew Tools (kolory, kształty, odstępy, Roboto) jako podstawa stylów UI; skrypt `scripts/sync-greencrew-ui.mjs` synchronizuje kopię ze wspólnego repozytorium,
- biblioteka komponentów React (`stagewire/ui`) i kreator elementów elektrycznych (listwa, grzebień, blok rozdzielczy, złączka, aparat modułowy, obudowa) jako pierwszy ekran na niej (ADR-066),
- przycisk „+ Nowe urządzenie…” (kreator) w panelu katalogu i w menu ☰, filtr listy katalogu także na schemacie blokowym (domyślnie bez aparatów DIN), upuszczanie pozycji z listy na schemat i na plan sali,
- topologia elektryczna (ADR-064): zaciski z torem i położeniem, mostki wewnętrzne (stałe, konfigurowalne, zależne od stanu), węzły elektryczne wyliczane z połączeń, grzebienie na zaciskach aparatów (warstwa montażu, styki z położenia), płyta montażowa dla elementów bez DIN, obudowy w pakietach, reguły V-040/041/046/047/050/052,
- ukrywanie osprzętu zamontowanego w szafach na schemacie blokowym (przycisk „Osprzęt DIN”, domyślnie ukryty w nowych projektach, dla starszych jako ulepszenie w oknie „Aktualizacja projektu”),
- rejestr migracji formatu i okno „Aktualizacja projektu” (menu ☰): starsze projekty otwierają się i można je świadomie zaktualizować do nowszych funkcji; pliki z nowszą wersją drobną otwierają się, a nieznane dane zostają przy zapisie,
- wbudowany pakiet 8 urządzeń Blackmagic Design (dane niezweryfikowane pomiarami),
- logo StageWire w dokumentacji.

### Zmieniono

- podkład wysokiej rozdzielczości rysowany z poziomów mipmap (8192 × 5120 px: z ok. 361 ms do ok. 17 ms na klatkę),
- nazwy plików eksportu zawierają nazwę projektu i obiektu.

### Poprawiono

- piętra i sale po teście w Tauri (#10): Parter to P0 (skrót piętra z nazwy), podpis lokalizacji bloku nie gubi pozycji U, PDF racka podaje lokalizację, sala z samym rackiem ma ramkę, „→” w PDF nie zamienia się na „?”, rysunek PDF schematu wypełnia arkusz, etykieta „cofnij” po „Uporządkuj”.
- style w oknie Tauri: Tauri dopisywał nonce do `style-src`, przez co przeglądarka pomijała `'unsafe-inline'` i blokowała atrybuty `style="…"` oraz style paneli racka, szafy i 3D (w Edge wszystko wyglądało dobrze); test CSP odtwarza teraz politykę okna Tauri,
- tryb Rack i szafy po teście w Tauri: narzędzia schematu są ukryte w trybie Rack/Szafa, tytuł racka i panel pokazują salę (z wyborem sali), zaznaczenie urządzenia przełącza na jego rack, nowy rack od razu jest wybrany; podpowiedź ☰ nie zasłania menu, pola tekstowe bez autouzupełniania przeglądarki, eksporty proponują folder ostatniego zapisu; „Uporządkuj” stawia niepołączone urządzenia sali w kolumnie jej połączonych urządzeń, więc kable z innych sal rzadziej przechodzą przez jej ramkę.

### Znane ograniczenia

- format projektu `1.0.0-draft` może się zmienić,
- PDF racków, szaf i listy kabli są czarno-białe,
- widok przejścia i 3D pokazują jedną salę,
- instalator nie jest podpisany certyfikatem.
