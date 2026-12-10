# Podgląd mobilny: synchronizacja statusów montażu (projekt)

Status: **projekt do decyzji, bez implementacji** (#24, etap 2). Etap 1 to podgląd tylko do odczytu: plik HTML z menu ☰ „Podgląd mobilny (HTML)…” albo `cli mobile`.

## Cel

Ekipa na miejscu zmienia na telefonie status kabla lub urządzenia (przygotowany, ułożony, podłączony, oznaczony, przetestowany, zwrot) i ekipę, bez sieci. Zmiany wracają do projektu na komputerze realizatora bez gubienia czyichś prac.

## Założenia

- Nie ma serwera. Wymiana odbywa się plikami: AirDrop, komunikator, pendrive albo kabel.
- Telefon nigdy nie zmienia pliku projektu. Zapisuje tylko **dziennik zmian** w pamięci przeglądarki i eksportuje go do pliku.
- Synchronizowane są wyłącznie pola z ADR-069 (`workStatus`, `crew`, `returnStatus`). Pozostałe dane (połączenia, kable, nazwy) zmienia tylko edytor.

## Dziennik zmian (`stagewire-worklog/1`)

```json
{ "format": "stagewire-worklog/1", "projectId": "prj_…", "baseExport": "2026-12-10 10:00", "device": "losowy identyfikator telefonu",
  "entries": [ { "seq": 1, "at": "2026-12-10T11:02:13Z", "who": "Wizja", "target": { "kind": "cable", "id": "cbl_…" },
                 "field": "workStatus", "from": "laid", "to": "connected" } ] }
```

- `from` to wartość, którą telefon widział przed zmianą. Na tej wartości opiera się wykrywanie konfliktów.
- `seq` rośnie na jednym telefonie. Para (`device`, `seq`) identyfikuje wpis, więc ponowny import tego samego pliku nic nie zmienia.
- `who` to ekipa wpisana na telefonie. To nie jest uwierzytelnienie, tylko podpis.

## Scalanie w edytorze („Importuj dziennik prac…”)

Dla każdego wpisu, w kolejności `at`:

1. Inny `projectId`: odrzuć cały plik z komunikatem.
2. Obiekt nie istnieje (usunięty po eksporcie): pomiń wpis i pokaż go na liście pominiętych.
3. Bieżąca wartość pola równa się `from`: zastosuj `to`. To przypadek bez konfliktu.
4. Bieżąca wartość równa się `to`: nic nie rób (ta sama zmiana przyszła z dwóch źródeł).
5. Inaczej to **konflikt**: ktoś zmienił pole po eksporcie podglądu.

Rozwiązywanie konfliktów:
- **Status prac** jest uporządkowany (przygotowany < ułożony < podłączony < oznaczony < przetestowany). Domyślnie wygrywa dalszy etap, a realizator widzi listę i może to zmienić przed zatwierdzeniem. Cofnięcie statusu (np. „przetestowany” → „ułożony” po wykryciu usterki) nigdy nie dzieje się automatycznie przy konflikcie.
- **Ekipa** i **zwrot**: brak porządku, więc konflikt zawsze trafia do decyzji realizatora. Domyślnie zostaje wartość z edytora.

Import to jedna transakcja w edytorze (jeden krok Ctrl+Z). Okno przed zatwierdzeniem pokazuje: zastosowane, pominięte i konflikty z propozycją.

Walidacja zostaje niezależna od statusu (ADR-069). Kabel „przetestowany” z błędem walidacji nadal pokazuje błąd.

## Czego nie robimy

- Nie scalamy całych plików projektu z telefonu: telefon nie ma pełnego modelu i nie powinien go zmieniać.
- Nie używamy zegara telefonu do rozstrzygania konfliktów („ostatni wygrywa”). Zegary telefonów bywają przestawione, a godzina nie mówi, która informacja jest prawdziwa.
- Nie synchronizujemy w czasie rzeczywistym. To osobna decyzja (serwer, konta, prywatność).

## Otwarte pytania do właściciela

1. Czy telefon ma też dodawać notatkę lub zdjęcie usterki? Zdjęcia zwiększają rozmiar dziennika, a przy plikach przesyłanych komunikatorem to ma znaczenie.
2. Czy „przetestowany” ma wymagać podpisu ekipy (pole `who` niepuste)?
3. Czy podgląd ma pokazywać stan dziennika z innych telefonów? To wymaga wymiany plików między telefonami.
