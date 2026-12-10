# Sale i piętra na schemacie blokowym (projekt)

Data: 2026-11-30. Status: do akceptacji.

## Po co

Zlecenie: jeden obiekt, którego szafy sterownicze i odbiorniki są rozrzucone po 7 pomieszczeniach na 3 piętrach. Schemat blokowy ma być dokumentacją serwisową dla lokalnych techników. Na jego podstawie mają wymienić bezpiecznik konkretnego żyrandola albo znaleźć bramkę od światła technicznego. Przy każdym ogniwie łańcucha (żyrandol → dimmer → bezpiecznik) musi być jasno napisane, **gdzie ono fizycznie jest: piętro i pomieszczenie**.

Komplet dokumentacji dla technika to **schemat blokowy** (co z czym, gdzie stoi) oraz **PDF widoku każdej szafy** (gdzie w szafie jest aparat o danym oznaczeniu). Schemat nie musi pokazywać rzędu i modułu bezpiecznika. Wystarczy oznaczenie (np. F3) i szafa wraz z jej lokalizacją.

Rzutów pięter jeszcze nie ma. Lokalizację trzeba więc móc rozpisać **na samym schemacie, bez planu**. Gdy przyjdą rzuty, rysuje się na planie te same sale i rozstawia w nich urządzenia, bez wpisywania czegokolwiek drugi raz.

## Cele

1. Piętra jako osobne pojęcie (nazwa i kolejność).
2. Sala może istnieć bez obrysu („nienarysowana”) i należeć do piętra.
3. Urządzenie, rack i szafę można przypisać do sali bez stawiania na planie.
4. Na schemacie: ramki pięter zawierające ramki sal, a w każdym bloku podpis lokalizacji.
5. To samo w PDF schematu. PDF szafy podaje lokalizację szafy.
6. Później: na planie rysuje się obrys istniejącej sali, a przypisane do niej urządzenia czekają na liście „do rozstawienia”.

## Poza zakresem

- Długości kabli między piętrami, kable przez kilka sal po kolei (A → B → C).
- Podświetlanie całego łańcucha zasilania i sterowania po kliknięciu.
- Raport lub CSV „urządzenia wg lokalizacji”.
- Widok 3D wielu pięter.
- Pozycja aparatu w szafie (rząd, moduł) na schemacie blokowym. Podaje ją PDF szafy.

## Czego nie wolno zepsuć

- **Jedna lokalizacja na urządzenie.** Nie może powstać stan „schemat mówi sala A, plan mówi sala B”.
- **Nic nie przenosi się po cichu.** Zmiana sali przez postawienie na planie jest widoczna i można ją cofnąć.
- **Ramka na schemacie nie kłamie.** Blok leżący wewnątrz ramki sali należy do tej sali, także w PDF.
- **Istniejące projekty** otwierają się bez utraty danych i nie zmieniają wyglądu bez zgody użytkownika (ADR-065).
- **`floorLevelMm` zostaje bez zmian.** To fizyczna wysokość podłogi sali (np. realizatorka na górze widowni), a nie numer piętra.

## Podejścia

| Podejście | Na czym polega | Wada |
|---|---|---|
| **A. Sala jako dane, obrys później (wybrane)** | Sala może istnieć bez obrysu. Ramka na schemacie *jest* tą salą. Lokalizacja urządzenia to jedno pole. | Kod planu, 3D i PDF musi znieść salę bez obrysu. |
| B. Ramki tylko na schemacie, łączone z salą później | Zagnieżdżone grupy z łączeniem „ramka = sala”. | Dwa źródła prawdy, do tego synchronizacja i ostrzeżenia o rozjazdach. |
| C. Tekst „piętro / pomieszczenie” przy urządzeniu | Ramki generowane z tekstu. | Literówki tworzą nowe sale. Nie ma czego przypisać do rzutów. |

Julek wybrał A. Przekonało go to, że nie ma kroku łączenia ani podwójnego wpisywania: sala utworzona na schemacie jest od razu na liście sal planu i odwrotnie.

## Projekt

### Model danych

- **Piętra:** nowa kolekcja w korzeniu projektu, `floors[flr_*] = { name, order }`. `order` to liczba całkowita, która ustala kolejność na schemacie (niższe na górze). Nazwa jest wymagana i unikalna.
- **Sala:** `spaces[id].floorId?`. Bez pola sala ma status „bez piętra”. `spaces[id].boundary` staje się opcjonalne: brak obrysu oznacza salę nienarysowaną. Tworzenie sali bez obrysu to nowe polecenie (np. `plan.addRoom(id, name, floorId?)`). Nazwa sali jest wymagana.
- **Przypisanie bez planu:** `assignedSpaceId?` w `equipment[id]`, `racks[id]` i `cabinets[id]`.
- **Lokalizacja efektywna:** jedna funkcja w `src/`, np. `locationOf(p, id) → { spaceId, floorId?, via? }`. Działa zgodnie z dzisiejszym `effectivePosition` i ustala lokalizację według pierwszej pasującej reguły:
  1. Obiekt zamontowany w szafie lub racku (`din`, `plate`, `mount`; także szafa w racku), gdy obudowa ma lokalizację: lokalizacja obudowy, rekurencyjnie. `via` wskazuje obudowę.
  2. Własne położenie obiektu na planie (`placements`): `placement.spaceId`.
  3. `assignedSpaceId`.
  4. Brak lokalizacji.

  *Moja decyzja:* reguła 2 obejmuje także obiekt zamontowany w obudowie, która nie ma lokalizacji. Tak działa dziś `effectivePosition` i nie trzeba poprawiać istniejących plików.
- **Niezmienniki** (sprawdzane w `invariants.ts`):
  - `assignedSpaceId` występuje tylko u obiektu, który nie ma własnego położenia na planie i nie jest zamontowany.
  - Polecenia stawiania na planie i montażu usuwają `assignedSpaceId`.
  - Zdjęcie z planu ustawia `assignedSpaceId` na salę, w której obiekt stał. Zdjęcie z szafy lub racka ustawia salę obudowy (jeśli ją ma). Dzięki temu obiekt nie wypada z ramki.
- **Ostrzeżenie walidacji** (*moja decyzja*): obiekt zamontowany w obudowie z lokalizacją, który ma też własne położenie na planie w innej sali, dostaje ostrzeżenie. Dziś montaż nie kasuje położenia, więc takie dane mogą istnieć. Wygrywa obudowa (reguła 1), ostrzeżenie mówi, co poprawić, a niczego nie kasujemy automatycznie.
- **Usunięcie sali:** obiekty przypisane do niej tracą przypisanie, tak jak dziś tracą położenie. W UI wymaga to potwierdzenia, jak obecnie. Usunięcie piętra: jego sale przechodzą do stanu „bez piętra” i nie są kasowane.
- **ADR-011 i `zoneId`** (*moja decyzja*): ADR-067 zastępuje ADR-011 w sprawie lokalizacji. W ADR-011 dopisuje się „zastąpiona przez ADR-067”. Pole `zoneId` zostaje w typach i plikach bez zmian (bez kasowania danych), ale nic go nie używa. `Space.parentId` z DOMAIN-MODEL nie jest wprowadzany. Piętro to osobna kolekcja, a DOMAIN-MODEL dostaje aktualizację.
- **Wersja formatu** (*moja decyzja*):
  - To pierwsze podniesienie MINOR. Wcześniejsze addytywne pola go nie podnosiły, ale ADR-065 tego wymaga.
  - `CURRENT_FORMAT` → `1.1.0-draft` oraz migracja `1.0.0-draft → 1.1.0-draft` (tylko numer wersji, bez przekształcania danych).
  - Nowy plik w płaskim katalogu `fixtures/` z piętrami, salą bez obrysu i przypisaniami, dopisany do listy `FIXTURES` w `test/helpers.ts`.
  - Komentarz w `migrations.ts` o `fixtures/format/` poprawia się na zgodny ze stanem faktycznym.
  - Schemat JSON dostaje `floors` oraz opisy nowych pól, potem `npm run gen:validator`.

### Schemat blokowy

- **Ramki:**
  - Ramka sali obejmuje węzły, których lokalizacja efektywna to ta sala. Węzły to urządzenia widoczne na schemacie oraz szafy narysowane jako blok.
  - Ramka piętra obejmuje ramki swoich sal.
  - Sale bez piętra tworzą ramki bez ramki nadrzędnej.
  - Ramki liczy się z prostokąta otaczającego węzły, tak jak obecne grupy (`groupFrames`). Ramki pięter i sal mają inny styl niż grupy, żeby ich nie mylić.
  - Sala bez przypisanych węzłów nie ma ramki. Widać ją tylko w panelu „Sale i piętra”.
- **Podpis lokalizacji w bloku:**
  - Dodatkowa linia pod nazwą, np. `P2 · Rozdzielnia R2`.
  - Urządzenie w obudowie dostaje dopisek obudowy: `P2 · Rozdzielnia R2 · RG-2` dla szafy albo `P2 · Rozdzielnia R2 · Rack A, U12` dla racka.
  - `nodeSize` uwzględnia tę linię.
  - Szafa jako blok pokazuje swoją lokalizację.
  - Obiekt bez lokalizacji nie ma tej linii.
- **Układ automatyczny:** gdy ramki są włączone, `autoLayout` układa pasy według pięter (`order`), wewnątrz piętra według sal, a obiekty bez lokalizacji idą na koniec. Po automatycznym ułożeniu ramki nie nachodzą na siebie.
- **Ręczne przesuwanie i zmiana sali** (*moja decyzja*):
  - „Przenieś do sali…” przesuwa blok obok bloków docelowej sali, na prawo od jej ramki, w pierwszym wolnym miejscu. Sala bez bloków: pod ostatnią ramką.
  - Gdy ramka sali obejmuje blok innej sali (po ręcznym przeciąganiu) albo ramki sal różnych pięter na siebie nachodzą, lista uwag schematu pokazuje ostrzeżenie z podpowiedzią „Uporządkuj schemat”.
  - Eksport PDF schematu przy takim ostrzeżeniu informuje o nim przed zapisem i pozwala kontynuować.
- **Przypisywanie** (w etapie 1 bez zaznaczania wielu bloków na kanwie, bo dziś go nie ma; dochodzi w etapie 1b):
  - Panel „Sale i piętra” przy schemacie: dodaj, zmień nazwę i usuń piętro lub salę, zmień kolejność pięter, zmień piętro sali.
  - W tym samym panelu jest lista obiektów z polami wyboru, filtrem i akcją „Przenieś zaznaczone do sali…”. Wzorem jest panel „Do rozmieszczenia”. Tak przypisuje się wiele obiektów naraz.
  - Pojedynczy blok: pole „Sala” w panelu właściwości urządzenia, racka i szafy (lista pogrupowana według pięter oraz „bez sali”).
  - Dla obiektów w obudowie z lokalizacją pole jest nieaktywne, z dopiskiem „lokalizacja szafy RG-2”.
  - Obiekt stojący na planie można przenieść tylko na planie. Pole pokazuje salę i dopisek „stoi na planie”.
- **„Grupy wg sal”** (*moja decyzja*): przy włączonych ramkach sal przycisk jest ukryty, bo dublowałby ramki. Istniejące grupy automatyczne zostają w pliku i dalej się rysują. Nie kasujemy ich, użytkownik może je usunąć sam. Opis ulepszenia w oknie „Aktualizacja projektu” o tym wspomina.
- **Włączanie:**
  - Ramki i podpisy lokalizacji to zmiana wyglądu istniejących danych. Istniejące sale z obrysami od razu dałyby ramki.
  - Dlatego jest ustawienie widoku schematu „Ramki sal i pięter”. Nowy projekt ma je włączone.
  - Starszy projekt dostaje wpis w `UPGRADES` (ADR-065) i użytkownik włącza je w oknie „Aktualizacja projektu”. Ustawienie można też przełączyć ręcznie.

### PDF

- **Schemat:** eksport korzysta z tej samej listy rysowania, więc zawiera ramki i podpisy lokalizacji. Ramki pięter i sal muszą być czytelne w wersji czarno-białej (styl linii, nie tylko kolor).
- **Szafa** (*moja decyzja*): podtytuł strony PDF szafy dostaje lokalizację szafy (`P2 · Rozdzielnia R2`). Tabela osprzętu z rzędem i modułem już istnieje. Nazwa aparatu w PDF szafy jest ta sama co na schemacie, więc technik dopasuje F3 ze schematu do F3 w szafie.

### Plan (etap 2)

- Lista sal na planie pokazuje salę nienarysowaną z dopiskiem „bez obrysu” i akcją „Narysuj obrys”, która używa obecnego rysowania obrysu dla istniejącego `id`.
- Taka sala nie może być aktywną salą do edycji, dopóki nie ma obrysu.
- Panel „Do rozmieszczenia” pokazuje najpierw pozycje przypisane do aktywnej sali, a potem resztę.
- Postawienie na planie obiektu przypisanego do innej sali przenosi go do nowej sali i pokazuje komunikat, np. „Lampa 3 była przypisana do sali A, teraz stoi w sali B”, z możliwością cofnięcia.
- Widok „Cały budynek” dostaje wybór piętra, bo sale z różnych pięter inaczej nakładają się na siebie. Sale bez piętra są widoczne zawsze.

### Etap 1: plan, 3D i PDF przy sali bez obrysu

Już w etapie 1 sala bez obrysu nie może niczego wywrócić ani zostać wybrana domyślnie.

- **Miejsca do poprawy:**
  - `plan.placeMissing` (`src/plan.ts` ok. wiersza 264),
  - `web/plan.ts` w wierszach ok. 113, 174, 508 i 527,
  - `src/planPdf.ts`.
- **Domyślne „pierwsza sala”:** `spaceId()` w `web/plan.ts`, domyślny argument `buildScene` i wybór sali w `planPdf` mają wybierać pierwszą salę **z obrysem**.
- **Już odporne, ale do sprawdzenia testem:** `nextFreeOrigin`, `planDrawList`, V-030 w `validation.ts`.
- **`buildScene` w `src/view3d.ts`:** dziś przy braku obrysu rysuje zastępczą podłogę 10 × 10 m. Dla sali bez obrysu ma zamiast tego zwrócić pustą scenę, a UI ma pokazać „Sala nie ma jeszcze obrysu”.

Zachowanie: sala bez obrysu nie jest rysowana na planie, nie da się jej wybrać jako aktywnej, nie ma eksportu PDF planu, a 3D pokazuje powyższy komunikat.

## Etapy i PR-y

1. **Etap 1, potrzebny do bieżącego zlecenia:**
   - model (piętra, sala bez obrysu, przypisanie, lokalizacja efektywna, niezmienniki, ostrzeżenie, migracja, ADR),
   - odporność planu, 3D i PDF na salę bez obrysu,
   - ramki, podpisy, układ i ostrzeżenia na schemacie,
   - panel „Sale i piętra” i pole „Sala”,
   - PDF schematu i lokalizacja w PDF szafy.

   Proponowany podział: PR 1 model i odporność z testami, PR 2 schemat, panel i PDF.
1b. **Zaznaczanie wielu bloków na schemacie** (ulepszenie wygody, osobny PR po etapie 1, przed etapem 2):
   - Ctrl+klik dodaje lub usuwa blok z zaznaczenia, a przeciągnięcie po pustym miejscu zaznacza ramką.
   - Zaznaczone bloki przeciąga się razem (jeden krok cofania).
   - „Przenieś do sali…” działa na całe zaznaczenie. Bloki trafiają obok ramki docelowej sali i zachowują wzajemny układ.
   - Inne akcje na wielu blokach (usuwanie, grupy) nie wchodzą w zakres. Dopisuje się je, gdy będą potrzebne.
   - Zaznaczenie żyje tylko w edytorze, a nie w pliku projektu.
2. **Etap 2:** strona planu, czyli „Narysuj obrys”, lista do rozstawienia dla sali, komunikat o przeniesieniu i wybór piętra.

## Zasady repo, które obowiązują

- Przed pracą zgłoszenie (issue) z celem i sposobem sprawdzenia.
- Nowy wpis ADR-067 w `docs/mvp/DECISIONS.md` (z adnotacją przy ADR-011), aktualizacja DOMAIN-MODEL oraz wpis w `CHANGELOG.md`.
- Teksty UI po polsku, wg zasad GreenCrew Tools.
- Logika w `src/` z testami vitest:
  - lokalizacja efektywna, w tym obudowa bez lokalizacji i szafa w racku,
  - niezmienniki przy każdym poleceniu stawiania, montażu i zdejmowania,
  - ostrzeżenie o sprzecznym położeniu,
  - migracja i korpus,
  - ramki, `autoLayout` i ostrzeżenie o nachodzących ramkach,
  - sala bez obrysu w drawlist, 3D, PDF i domyślnym wyborze sali.
- Testy UI (`bench/test-*-ui.mjs`) wymagają Edge, a sesja deweloperska działa na Linuksie. Opis PR oddziela to, co sprawdzono tutaj, od tego, co trzeba sprawdzić na Windows.

## Zostawione wykonawcy

- Dokładny wygląd ramek pięter i sal (kolory, styl linii, podpis), o ile odróżniają się od grup i są czytelne w czerni i bieli.
- Nazwy poleceń i funkcji.
- Skróty w podpisie lokalizacji (np. `P2` i pełna nazwa piętra w ramce).
- Dokładne miejsce, w które trafia blok po „Przenieś do sali…”, o ile leży poza innymi ramkami.
