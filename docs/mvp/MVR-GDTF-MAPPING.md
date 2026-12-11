# MVR i GDTF: mapowanie na model StageWire (#26, ADR-071)

GDTF (General Device Type Format, DIN SPEC 15800) opisuje typ oprawy: plik `.gdtf` to archiwum ZIP z `description.xml`, modelami 3D i grafikami.
MVR (My Virtual Rig, DIN SPEC 15801) opisuje scenę: plik `.mvr` to archiwum ZIP z `GeneralSceneDescription.xml` i opcjonalnie plikami `.gdtf`.
StageWire czyta i zapisuje tylko to, co jest potrzebne do planu, schematu, adresacji DMX i bilansu mocy. Wszystko inne jest pomijane i zgłaszane w raporcie importu.

## GDTF → urządzenie w pakiecie użytkownika

| GDTF | StageWire | Uwagi |
|---|---|---|
| `FixtureType/@Manufacturer` | `manufacturer` | brak = „Nieznany producent” |
| `FixtureType/@LongName`, `@Name`, `@ShortName` | `model` | pierwsza niepusta |
| `FixtureType/@Description` | `description` | do 400 znaków |
| `FixtureType/@FixtureTypeID` | `ext.gdtf.fixtureTypeId`, `source.ref` | dopasowanie definicji przy imporcie MVR |
| `GDTF/@DataVersion` | `ext.gdtf.dataVersion` | |
| nazwa pliku `.gdtf` | `ext.gdtf.file`, `source.ref` | to samo co `GDTFSpec` w MVR |
| `PhysicalDescriptions/Properties/Weight/@Value` [kg] | `weightKg` | |
| `Properties/PowerConsumption/@Value` (suma) albo `WiringObject[@ComponentType=Consumer]/@ElectricalPayLoad` (suma) [W] | `powerW` | brak = pobór nieznany (nie 0 W), jak w StageCalc |
| `Models/Model` geometrii najwyższego poziomu: `@Width`, `@Length`, `@Height` [m] | `dimensionsMm` (szer., głęb., wys.) | brak = urządzenie bez wymiarów |
| `PhysicalDescriptions/Connectors/Connector` (`@Name`, `@Type`); bez nich `WiringObject/@ConnectorType` | `ports` | tabela złączy niżej |
| `DMXModes/DMXMode/@Name` + największy `DMXChannel/@Offset` w DMXBreak 1 | `ext.gdtf.modes[{name, channels}]` | liczba kanałów trybu (adresów) |

Kategoria: `oświetlenie`, tag `gdtf`. Źródło: `datasheet`, `generated: true`, bez daty weryfikacji (dane robocze, oznaczone w bibliotece jako niezweryfikowane).
Pakiet: `user-gdtf` („Import GDTF”), licencja: warunki pliku źródłowego (producent albo GDTF Share). Pliki `.gdtf` nie są przechowywane ani rozpowszechniane przez StageWire.

### Złącza

| Typ GDTF (nazwa albo typ) | Złącze | Sygnały | Kierunek |
|---|---|---|---|
| XLR5 | `std/xlr-5` | `std/dmx` | „Out”, „Thru”, „Link” w nazwie = wyjście, inaczej wejście |
| XLR3 | `std/xlr-3` | `std/dmx` | jw. |
| XLR4 | `std/xlr-4` | `std/power-dc` | jw. |
| PowerCon (także TRUE1) | `std/powercon` | `std/power-ac` | jw., grupa „Zasilanie” |
| IEC C13/C14 | `std/iec-c14` | `std/power-ac` | jw. |
| Schuko, CEE 7 | `std/schuko` | `std/power-ac` | jw. |
| RJ45, etherCON, Ethernet | `std/rj45` | `std/ethernet`, `std/artnet`, `std/sacn` | jw. |

Inne typy (USB, złącza fabryczne, światłowód itd.) są pomijane i wymienione w raporcie. Gdy GDTF nie opisuje złącza DMX, dodawane jest wejście „DMX In” XLR-5 z notatką „założone”, a raport to mówi.

### Pomijane elementy GDTF

`AttributeDefinitions`, `Wheels`, `Emitters`, `Filters`, `ColorSpace`, `DMXProfiles`, `CRIs`, `Protocols` (RDM, Art-Net, sACN jako opis protokołu), `FTPresets`, `Revisions`, modele 3D i grafiki, funkcje kanałów (`LogicalChannel`, `ChannelFunction`), geometrie poza wymiarami obudowy (głowice, wiązki), wiele DMXBreak (adresujemy tylko pierwszy).

## Adres DMX instancji

`equipment[id].dmx = { universe, address, mode? }`: universe 1–32768, adres 1–512, tryb = nazwa `DMXMode` z `ext.gdtf`. Liczba kanałów pochodzi z trybu; bez GDTF jest nieznana.
Walidacja: V-063 kolizja zakresów w universe (ostrzeżenie), V-064 zakres wychodzi poza 512 (ostrzeżenie), V-065 liczba kanałów nieznana, kolizji nie sprawdzono (informacja).

## Eksport MVR

Eksportowane są urządzenia z definicją GDTF albo adresem DMX, które stoją na planie (bezpośrednio albo w racku/szafie na planie). Pozostałe trafiają do raportu „pominięte”.

| StageWire | MVR |
|---|---|
| piętro sali (`floors[].name`) | `Layer/@name` (bez piętra: „StageWire”) |
| instancja | `Fixture/@name`, `@uuid` (stały: skrót z ID projektu i ID instancji) |
| położenie w budynku: początek sali + `position` [mm], z + rzędna piętra | `Matrix` przesunięcie `{x,y,z}` [mm] |
| `rotationDeg` (wokół osi pionowej, przeciwnie do wskazówek zegara, oś Y planu w górę) | `Matrix` wiersze u, v (obrót wokół Z) |
| `ext.gdtf.file` | `GDTFSpec` |
| tryb DMX | `GDTFMode` |
| `dmx` | `Addresses/Address[@break=0]` jako liczba bezwzględna (universe−1)·512 + adres |
| `tag` (albo numer kolejny) | `FixtureID`, `FixtureIDNumeric` |

Nie eksportujemy: plików `.gdtf` (nie przechowujemy ich; odbiorca musi je mieć), pochylenia i przechyłu (StageWire ma tylko obrót w planie), kratownic, obiektów sceny, sal, kabli i tras, klas (`Classing`), punktów skupienia (`Focus`), symboli (`AUXData/Symdef`).

## Import MVR

1. Oprawa o UUID z eksportu StageWire tego projektu → aktualizacja położenia, obrotu i adresu istniejącej instancji (zablokowane na planie nie są przesuwane; zamontowane w racku lub szafie dostają tylko adres).
2. Inna oprawa, której `GDTFSpec` (nazwa pliku) albo FixtureTypeID pasuje do definicji projektu lub urządzenia z katalogu → nowa instancja w wybranej sali (`FixtureID` jako oznaczenie).
3. Pliki `.gdtf` dołączone do archiwum są najpierw importowane do pakietu „Import GDTF”.
4. Oprawa bez pasującej definicji → pomijana i wymieniona („zaimportuj pliki .gdtf i powtórz”).

Położenie z MVR jest w układzie sceny; przy imporcie odejmujemy początek sali docelowej i rzędną jej piętra. Całość to jeden krok cofania.
Raport „nieobsługiwane elementy” wymienia wszystkie inne elementy sceny z liczbą wystąpień, np. `Truss`, `SceneObject`, `VideoScreen`, `Projector`, `Support`, `GroupObject`, `Classing`, `Symdef`, `Focus`, `Geometries`, `Connections`, `Protocols`, `CustomCommands`, `Overwrites`. Oprawy wewnątrz `GroupObject` są importowane bez przesunięcia grupy (zgłoszone w uwagach). Pomijane bez zgłaszania: `UserData` (dane innych programów), `AUXData` jako kontener, `FixtureIDNumeric`, `UnitNumber`, `CustomId`.

## Sprawdzenie ręczne (poza testami automatycznymi)

1. Eksport: w StageWire nadaj oprawom z GDTF adresy, ustaw je na planie (także z obrotem 90°) i zapisz `scena.mvr`.
2. Otwórz plik w programie obsługującym MVR (np. GDTF Share Builder/MVR viewer, Capture, Vectorworks Spotlight, grandMA3 onPC, Depence) z tymi samymi plikami `.gdtf` w bibliotece programu.
3. Sprawdź: liczba opraw, nazwy, położenie względem siebie (w mm), wysokość, obrót, tryb i adres (universe.adres).
4. Import: zapisz w tamtym programie scenę z dodatkową oprawą, kratownicą i zmienionym adresem; zaimportuj do StageWire i sprawdź raport, adres i położenie.
