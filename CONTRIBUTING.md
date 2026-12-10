# Współpraca przy StageWire

Dziękujemy za zainteresowanie projektem. StageWire jest wczesną wersją roboczą, więc przed większą zmianą otwórz issue i opisz cel oraz sposób sprawdzenia. Błędy bezpieczeństwa zgłaszaj zgodnie z [SECURITY.md](SECURITY.md), bez publikowania danych w issue.

## Licencja wkładu

Projekt jest na licencji [PolyForm Shield 1.0.0](LICENSE). Wysyłając zmianę, potwierdzasz, że masz prawo ją przekazać i zgadzasz się, żeby właściciel praw (GreenCrew) udostępniał ją na warunkach tej licencji oraz, w razie potrzeby, na innych warunkach.

## Uruchomienie

Wymagane: Node.js 22. Rust i zależności Tauri tylko do budowy aplikacji.

```powershell
cd stagewire
npm ci
npm test
npm run typecheck
```

Zmiana interfejsu wymaga też przejścia odpowiednich testów `node bench/test-*-ui.mjs` (Microsoft Edge). Zmiana schematu projektu lub pakietu wymaga `npm run gen:validator`; test `validator-fresh` pilnuje aktualności.

## Zasady zmian

- Małe, logiczne zmiany. Bez wielkich refaktorów i bez nowych zależności bez uzasadnienia.
- Logika (model, obliczenia, eksporty, import) w `stagewire/src/`, bez zależności od UI i z testami jednostkowymi. Interfejs w `stagewire/web/`.
- Dane z plików (projekt, pakiet urządzeń, podkład) są niezaufane: waliduj przed zapisem.
- Zmiana formatu danych to migracja, nigdy reset. Nie usuwaj danych użytkownika.
- Offline first: żadnych wywołań sieciowych, telemetrii ani zewnętrznych zasobów (obowiązuje ścisłe CSP).
- Teksty interfejsu po polsku, zgodnie z [zasadami pisania GreenCrew Tools](https://github.com/DjGreenKrk/GreenCrew_Tools_Docs): konkretnie, bez marketingu, błąd mówi co się stało i co dalej. Wartości techniczne z jednostkami.
- Decyzje wpływające na architekturę lub format opisz jako nowy ADR w [docs/mvp/DECISIONS.md](docs/mvp/DECISIONS.md).
- Aktualizuj dokumentację i [CHANGELOG.md](CHANGELOG.md), gdy zmienia się zachowanie.
- Nie dodawaj `node_modules`, `target`, `dist-web`, plików instalatorów, własnych projektów `.sw` ani danych osobowych.

## Dane urządzeń

Dodając urządzenia do katalogu lub przykładowego pakietu:

- używaj własnych opisów na podstawie dokumentacji producenta, nie kopiuj cudzych baz,
- wskaż źródło danych (`source`) i jego wiarygodność,
- uruchom `npm run packs:validate`.

Szczegóły: [docs/mvp/DEVICE-DB.md](docs/mvp/DEVICE-DB.md). Lista docelowych kategorii i modeli: [docs/mvp/LIBRARY-COVERAGE.md](docs/mvp/LIBRARY-COVERAGE.md).

### Jak dodać urządzenie do biblioteki

1. **Sprawdź, czy go nie ma** (przeglądarka biblioteki, skrót G) i do którego pakietu pasuje. Pakiety wbudowane leżą w `stagewire/src/catalog/`: `stagewire-audio`, `stagewire-wideo`, `stagewire-oswietlenie`, `stagewire-siec`, `stagewire-zasilanie`. Urządzenia jednego producenta z własnymi rejestrami mogą mieć osobny pakiet (jak `greencrew-blackmagic-design`).
2. **Zbierz źródło:** aktualna karta katalogowa lub instrukcja producenta (nazwa, wersja, adres). Nie używaj baz i bibliotek innych programów ani ich plików, nawet jako „podpowiedzi”.
3. **Opisz urządzenie** w pliku pakietu albo w programie (kreator „+ Nowe urządzenie…”: „Typowe porty” dla kategorii albo „Kopiuj porty z urządzenia” podobnego modelu, potem eksport do pliku):
   - `key` urządzenia i portów stałe na zawsze (z modelu i etykiety portu),
   - każdy port z panelu, z etykietą jak na obudowie i kolejnością od lewej do prawej,
   - złącza i sygnały z kluczy `std/…`; brakujący standard dodaj do `stagewire-registries` (wbudowane) albo jako `user/…` w pakiecie,
   - kategoria ze słownika ([DEVICE-DB §4](docs/mvp/DEVICE-DB.md#4-konwencje-nazw)), wymiary w mm, `rackUnits` dla urządzeń do racka,
   - opis własnymi słowami, do 400 znaków.
4. **Źródło i wiarygodność:** `source: { kind: "datasheet", ref, url }`. Dane przepisane przez skrypt lub model językowy oznacz `generated: true`. Datę `verified` ustawia tylko człowiek, który porównał wpis z dokumentem lub egzemplarzem. Niepewny port opisz w `note` zamiast zgadywać; nieznanych wymiarów nie wpisuj.
5. **Wersja pakietu i historia zmian:** poprawka danych podnosi wersję patch (`1.0.1`), nowe urządzenie lub port minor (`1.1.0`). Dopisz wpis w `changelog` pakietu i sprawdź numer poleceniem `npm run cli -- packs diff <stary> <nowy>` (stary plik weź z `git show main:ścieżka`). Nie usuwaj i nie zmieniaj kluczy już opublikowanych urządzeń i portów.
6. **Sprawdź:** `npm test` (test `builtin-packs` waliduje wszystkie pakiety wbudowane: brak błędów, licencja, źródło, kategoria) i `npm run packs:validate` dla pakietów w `packs/`. Ostrzeżenia przejrzyj; „dane niezweryfikowane” jest oczekiwane, dopóki nikt nie sprawdził egzemplarza.
7. **Nowy pakiet wbudowany** dopisz w `stagewire/src/catalog/index.ts` (import, `BUILTIN_IDS`, `BUILTIN_PACKS`) i w tabeli [LIBRARY-COVERAGE.md](docs/mvp/LIBRARY-COVERAGE.md).
8. **W PR** podaj źródła i zaznacz, które urządzenia sprawdzono na egzemplarzu.

## Pull requesty

Opisz zakres, sposób sprawdzenia (testy jednostkowe, interfejs, ręcznie w oknie Tauri) i znane ograniczenia. Odróżniaj to, co sprawdzono w przeglądarce, od tego, co sprawdzono w aplikacji.
