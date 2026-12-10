# Pokrycie biblioteki urządzeń: cel i stan

Lista docelowych kategorii i modeli dla wbudowanej biblioteki StageWire (#15, roadmapa #3). Priorytet wynika ze scenariusza referencyjnego ([MVP-SCOPE §2](MVP-SCOPE.md): konferencja, ~25 urządzeń, ~35 połączeń) i z tego, co najczęściej pojawia się na wydarzeniach w Polsce. Zasady danych: [DEVICE-DB.md](DEVICE-DB.md); jak dodać urządzenie: [CONTRIBUTING.md](../../CONTRIBUTING.md#jak-dodać-urządzenie-do-biblioteki).

**Priorytety:** P0 = potrzebne w scenariuszu referencyjnym; P1 = częste na eventach; P2 = uzupełnienie.
**Stan:** ✅ jest w bibliotece (z marką), ◐ jest tylko urządzenie ogólne (`Generic`), ○ brak.

Wszystkie wpisy z marką są na razie **niezweryfikowane** (`generated: true`, bez `verified`): powstały z publicznych kart katalogowych, a datę weryfikacji ustawia dopiero człowiek po porównaniu z dokumentem lub egzemplarzem. Biblioteka nie zawiera danych z baz innych programów (ADR-020).

## Pakiety wbudowane

| Pakiet | Zawartość |
|---|---|
| `stagewire-starter` | urządzenia ogólne (`Generic`) do szybkiego szkicu |
| `stagewire-registries` | słownik złączy, sygnałów i typów kabli |
| `greencrew-blackmagic-design` | 8 urządzeń Blackmagic Design (miksery ATEM, konwertery, rekordery, enkoder) |
| `stagewire-audio` | pulpit, stagebox, mikrofon przewodowy, odbiornik bezprzewodowy, DI, adaptery Dante, kolumna aktywna |
| `stagewire-wideo` | kamera PTZ, konwerter HDMI/SDI ze skalerem |
| `stagewire-oswietlenie` | węzeł Art-Net/sACN, ruchoma głowa wash |
| `stagewire-siec` | switche AV (pełny i pół racka), punkt dostępowy |
| `stagewire-zasilanie` | UPS do racka |

## Cel i stan według kategorii

| Kategoria | Prio | Docelowe modele (przykłady) | Stan |
|---|---|---|---|
| wideo / przełączanie | P0 | ATEM Mini Pro ISO, ATEM SDI Pro ISO; Roland V-8HD; ATEM Television Studio HD8 | ✅ 2 (Blackmagic) |
| wideo / kamery | P0 | kamera PTZ z SDI i NDI/IP (Panasonic AW-UE70, AW-UE100; Sony SRG-X400; BirdDog P400) | ✅ AW-UE70 |
| wideo / konwertery | P0 | Micro Converter HDMI↔SDI; Decimator MD-HX; AJA HA5/Hi5 | ✅ 4 |
| wideo / wyświetlacze | P0 | projektor laserowy (Epson EB-L, Panasonic PT-RZ), monitor podglądowy 24–32" | ◐ |
| wideo / LED | P0 | procesor LED (Novastar VX, Brompton Tessera S8) | ◐ |
| wideo / nagrywanie i streaming | P1 | HyperDeck, Streaming Encoder, Web Presenter | ✅ 3 |
| wideo / źródła | P1 | laptop, odtwarzacz mediów, serwer mediów | ◐ |
| audio / pulpity | P0 | Behringer X32 Compact, Midas M32R, Yamaha TF1/QL1, Allen & Heath SQ-5/dLive | ✅ X32 COMPACT |
| audio / stageboxy | P0 | Behringer S16/SD16, Midas DL16, Allen & Heath DT168 | ✅ S16 |
| audio / mikrofony | P0 | Shure SM58/Beta 58A; odbiorniki Shure ULXD4/SLXD4, Sennheiser EW-D | ✅ SM58, ULXD4 |
| audio / głośniki | P0 | QSC K12.2, RCF ART 7xx, Yamaha DXR; końcówki mocy (d&b D20, Lab.gruppen) | ✅ K12.2 |
| audio / DI i konwertery | P1 | Radial J48/ProDI/ProD2; Audinate AVIO; Focusrite Scarlett | ✅ 3 |
| audio / interkom | P2 | Green-GO, Clear-Com FreeSpeak, Riedel Bolero | ○ |
| oświetlenie / pulpity | P1 | grandMA3 onPC + command wing, ChamSys MQ50, ETC Element | ◐ |
| oświetlenie / węzły DMX | P1 | ENTTEC ODE Mk3, DMX USB Pro; Luminex LumiNode; splittery DMX | ✅ ODE Mk3 |
| oświetlenie / oprawy | P1 | wash LED (Martin MAC Aura XB, Robe LEDWash), spot, PAR LED, blinder | ✅ MAC Aura XB |
| sieć / switche | P0 | NETGEAR M4250, Luminex GigaCore, Cisco CBS350 | ✅ 2 |
| sieć / routery i AP | P0 | router (MikroTik, Ubiquiti), punkt dostępowy Wi-Fi 6 | ✅ U6+ (AP); router ○ |
| sieć / światłowody | P2 | konwertery mediów, przełącznice LC/SC, opticalCON | ○ |
| zasilanie | P1 | UPS do racka (APC SMT), listwy/PDU 19", rozdzielnice mobilne CEE | ✅ UPS; PDU ○ |
| sterowanie | P2 | Bitfocus Companion / Stream Deck, kontrolery PTZ (Panasonic AW-RP150) | ○ |
| synchronizacja | P2 | generatory sync i timecode | ○ |

## Następne kroki

1. Weryfikacja istniejących wpisów na egzemplarzach (ustawienie `source.verified`), zaczynając od P0.
2. P0 bez marki: projektor, procesor LED, router.
3. P1: pulpity oświetleniowe, PDU, kolejne pulpity audio.

Przy dodawaniu kolejnych modeli aktualizuj tę tabelę w tym samym PR.
