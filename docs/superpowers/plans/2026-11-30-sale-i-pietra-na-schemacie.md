# Sale i piętra na schemacie — plan wykonania

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** piętra, sale bez obrysu i przypisanie obiektów do sali, z ramkami piętro → sala i podpisem lokalizacji na schemacie blokowym i w PDF.

**Architecture:** lokalizacja obiektu to jedna funkcja `locationOf` w `src/location.ts`. Liczy ją z montażu w obudowie, położenia na planie albo nowego pola `assignedSpaceId`, a polecenia pilnują, żeby `assignedSpaceId` nigdy nie współistniało z położeniem ani montażem. Ramki sal i pięter oraz podpisy liczy się z `locationOf` (`src/roomFrames.ts`), tak jak dziś ramki grup. UI dochodzi w osobnym panelu `web/roomsUi.ts`.

**Tech Stack:** TypeScript 5, vitest, immer (Store/Mutator), pdf-lib, JSON Schema + ajv (generowany walidator).

**Spec:** `docs/superpowers/specs/2026-11-30-sale-i-pietra-na-schemacie-design.md`

## Global Constraints

- Logika w `stagewire/src/` bez zależności od UI, z testami vitest. Interfejs w `stagewire/web/`.
- Każda zmiana danych przez `Mutator` (jedno `store.dispatch` = jeden krok cofania). Błąd użytkownika = `CommandError` z polskim komunikatem.
- Identyfikatory pasują do `ID_PATTERN = /^[a-z]{2,5}_[0-9a-z]+$/`. Piętra mają prefiks `flr_`, sale (istniejące) `spc_`.
- Teksty UI po polsku, konkretnie, wg zasad GreenCrew Tools. Błąd mówi, co się stało i co dalej.
- Zmiana formatu to migracja, nie reset. Nie kasujemy danych użytkownika (`zoneId`, grupy `auto`, położenia zostają).
- Offline first, bez nowych zależności.
- `floorLevelMm` sali pozostaje bez zmian i nie jest mylone z piętrem.
- Przed każdym commitem w `stagewire/`: `npm test` i `npm run typecheck` zielone. Po zmianie `schema/` `npm run gen:validator`.
- Commity kończą się liniami:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_015FBd4AsZ44k2xKoWjnES8A
  ```
- PR 1 = zadania 1–5, PR 2 = zadania 6–9, PR 3 = zadanie 10. Przed PR 1 zgłoszenie na GitHubie z celem i sposobem sprawdzenia. Opis PR oddziela to, co sprawdzono na Linuksie (vitest, typecheck), od testów UI wymagających Edge na Windows.

## Review Focus

1. **Szafa w racku, rack na planie, aparat na szynie szafy.** Aparat dostaje salę racka (rekurencja w `locationOf`). Test w zadaniu 2.
2. **Usunięcie piętra z salami, do których coś przypisano.** Sale przechodzą do stanu „bez piętra”, a przypisania zostają. Test w zadaniu 1.
3. **Dwie sale o tej samej nazwie na różnych piętrach** (np. „Korytarz”). Nazwy sal nie muszą być unikalne, podpisy różnią się piętrem. Test w zadaniu 6.
4. **Stary projekt (1.0.0-draft) z narysowanymi salami.** Po otwarciu nie ma ramek, dopóki użytkownik nie włączy ulepszenia. Nowy projekt ma ramki od razu. Test w zadaniu 6.
5. **„Przenieś do sali…” cofa się jednym krokiem** (przypisanie i przesunięcie bloku razem). Test w zadaniu 7.

---

## PR 1: model i odporność

### Task 1: Piętra i sala bez obrysu

**Files:**
- Create: `stagewire/src/floors.ts`
- Modify: `stagewire/src/plan.ts` (polecenia `addRoom`, `setSpaceFloor`, `removeSpace`), `stagewire/src/invariants.ts`, `stagewire/schema/project.schema.json`
- Test: `stagewire/test/floors.test.ts`

**Interfaces:**
- Produces:
  - `interface Floor { name: string; order: number }`
  - `floorsOf(p: Project): [Id, Floor][]`, posortowane po `order`, potem po nazwie
  - `floorCmd.add(id: Id, name: string): Mutator`, gdzie `order` = max + 1
  - `floorCmd.rename(id: Id, name: string): Mutator`
  - `floorCmd.move(id: Id, delta: -1 | 1): Mutator`, który zamienia `order` z sąsiadem
  - `floorCmd.remove(id: Id): Mutator`, który usuwa `floorId` z sal tego piętra
  - `plan.addRoom(id: Id, name: string, floorId?: Id): Mutator`, który tworzy salę bez `boundary`
  - `plan.setSpaceFloor(id: Id, floorId: Id | null): Mutator`
  - `hasOutline(p: Project, spaceId: Id): boolean`, czyli `boundary?.length >= 3`, w `plan.ts`
  - Dane: `project.floors?: Record<Id, Floor>`, `spaces[id].floorId?: Id`
  - Pusta kolekcja `floors` jest usuwana z projektu, jak `groups` w `groupCmd.remove`.

- [ ] **Step 1: Write the failing tests** in `test/floors.test.ts`. Use the Store pattern from `test/groups.test.ts` (`syntheticProject(0,0,1,true)` with emptied `definitions/registries/spaces`).
  - `piętra mają kolejność i unikalne nazwy`:
    - add `flr_a` „Parter” and `flr_b` „Piętro 1”, then `floorsOf` gives ids `['flr_a','flr_b']`;
    - `move('flr_b', -1)` reverses the order;
    - `add('flr_c','Parter')` throws `/już istnieje/`;
    - `add('flr_d','  ')` throws `/Podaj nazwę piętra/`.
  - `sala bez obrysu`:
    - `plan.addRoom('spc_r','Rozdzielnia R2','flr_a')` gives a space with no `boundary`, `floorId === 'flr_a'` and `hasOutline` false;
    - `addRoom` with an unknown `floorId` throws `/Brak piętra/`;
    - `schemaErrors(state)` gives `[]`.
  - `usunięcie piętra zostawia sale bez piętra i ich przypisania`: room on `flr_a`, `floorCmd.remove('flr_a')`, then the space still exists, `floorId` is undefined and `state.floors` is undefined. The assignment part goes in once Task 2 exists; add an `it.todo` here and finish it in Task 2.
  - `setSpaceFloor(null)` usuwa piętro; nieznane piętro rzuca `/Brak piętra/`.
- [ ] **Step 2: Run** `cd stagewire && npx vitest run test/floors.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/floors.ts` and the `plan.ts` commands.
  - Schema: add a root property `"floors"` (object map of `{name: string, order: integer}`, `required: ["name","order"]`) and optional `floorId` on the space. `spaces` stays `idMap_any`, so nothing is needed there.
  - Invariant in `invariants.ts`: `spaces[id].floorId` points at an existing floor. Add `'floors'` to `COLLECTIONS`, and in the incremental branch treat `floors` like `spaces` (`structTouched = true`).
  - Run `npm run gen:validator`.
- [ ] **Step 4: Run** `npx vitest run test/floors.test.ts test/validator-fresh.test.ts test/incremental.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `Pietra i sala bez obrysu (model)`.

### Task 2: Lokalizacja efektywna i przypisanie do sali

**Files:**
- Create: `stagewire/src/location.ts`
- Modify:
  - `stagewire/src/plan.ts`: `place`, `placeRack`, `unplace`, `unplaceRack`, `removeSpace`
  - `stagewire/src/racks.ts`: `mount`, `unmount`, `removeRack`
  - `stagewire/src/cabinets.ts`: `mount`, `mountPlate`, `unmount`, `removeCabinet`
  - `stagewire/src/invariants.ts`
  - `stagewire/schema/project.schema.json`
- Test: `stagewire/test/location.test.ts`, then finish the `it.todo` in `test/floors.test.ts`

**Interfaces:**
- Consumes: `Floor`, `floorsOf`, `hasOutline` (Task 1); `effectivePosition`, `cabinetPosition`, `placementKey`, `rackPlacementKey` (`plan.ts`).
- Produces:
  - `interface Location { spaceId: Id; floorId?: Id; via?: { kind: 'cabinet' | 'rack'; id: Id } }`
  - `locationOf(p: Project, id: Id): Location | undefined`. `id` is an equipment, rack or cabinet id. Rules in the spec's order:
    1. enclosure with a location (recursively: cabinet in a rack, rack on the plan or assigned),
    2. own `placements` entry,
    3. `assignedSpaceId`.

    `via` = the nearest enclosure.
  - `assignCmd.assign(ids: Id[], spaceId: Id | null): Mutator`:
    - throws `/stoi na planie/` for an object with its own placement;
    - throws `/zamontowany w/` for a mounted object, with the enclosure name in the message;
    - throws `/Brak sali/` for an unknown room;
    - `null` removes the assignment.
  - Internal helper `keepRoom(d, id, spaceId | undefined)`. It sets `assignedSpaceId` when the object ends up with no placement and no mount.
  - Data: `assignedSpaceId?: Id` in `equipment[id]`, `racks[id]` and `cabinets[id]`.

- [ ] **Step 1: Write the failing tests** in `test/location.test.ts`:
  - `przypisanie bez planu`: `assign(['eqi_k'],'spc_r')` gives `locationOf(...).spaceId === 'spc_r'` and `floorId` equal to the room's floor.
  - `postawienie na planie usuwa przypisanie`: after `plan.place('eqi_k','spc_a',…)`, `assignedSpaceId` is undefined and `locationOf` returns `spc_a`. Same check for `placeRack` with a rack and with a cabinet.
  - `zdjęcie z planu zostawia salę`: `plan.unplace('eqi_k')` gives `assignedSpaceId === 'spc_a'`. Same for `unplaceRack`.
  - `montaż usuwa przypisanie, demontaż przypisuje salę obudowy`:
    - an assigned device after `cabCmd.mount` has no `assignedSpaceId`, and `locationOf` = cabinet room with `via = {kind:'cabinet', id}`;
    - after `cabCmd.unmount` it has `assignedSpaceId` = cabinet room;
    - same for `rackCmd.mount`/`unmount` and `mountPlate`.
  - `usunięcie racka lub szafy zostawia zawartość w sali` (`removeRack`, `removeCabinet`).
  - `aparat w szafie w racku na planie` → sala racka (Review Focus 1).
  - `obudowa bez lokalizacji, urządzenie z własnym położeniem` → room from its own placement.
  - `przypisanie obiektu na planie lub w obudowie rzuca błąd` (`/stoi na planie/`, `/zamontowany w/`).
  - `usunięcie sali kasuje przypisania do niej`: after `plan.removeSpace('spc_r')`, `locationOf` is undefined and the invariants pass.
  - `niezmiennik`: a Store that dispatches a raw mutator setting `assignedSpaceId` on a placed device throws, because the transaction is rejected.
  - `schemaErrors(state)` gives `[]` after each scenario.
- [ ] **Step 2: Run** `npx vitest run test/location.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `src/location.ts` and the changes to the commands.
  - `keepRoom` in the unplace and unmount paths must read `locationOf` **before** the delete.
  - New invariants in `invariants.ts`:
    - `assignedSpaceId` points at an existing space;
    - it does not coexist with its own placement or with `din`, `plate` or `mount`. This applies to equipment, racks and cabinets.
  - Schema: optional `assignedSpaceId` (`$ref id`) in `instance`, `rack` and `cabinet`. Then run `gen:validator`.
- [ ] **Step 4: Finish the `it.todo`** from Task 1: after removing the floor, the assignment to the room stays.
- [ ] **Step 5: Run** `npm test`. Expected: PASS, and the existing `multiroom`, `racks`, `cabinets`, `lock` and `incremental` tests are still green.
- [ ] **Step 6: Commit** `Lokalizacja efektywna i przypisanie do sali`.

### Task 3: Ostrzeżenie o sprzecznym położeniu

**Files:**
- Modify: `stagewire/src/validation.ts`
- Test: `stagewire/test/location.test.ts` (new `describe`)

**Interfaces:**
- Consumes: `locationOf` (Task 2).
- Produces: a rule with the next free number `V-0NN`. Check it with `grep -o "V-0[0-9]*" src/validation.ts | sort -u` and record it in the ADR in Task 4.
  - Level `warning`, subject = device id.
  - Message: `„${name}” jest zamontowany w ${enclosureName} (sala ${roomA}), ale ma też własne położenie na planie w sali ${roomB}. Zdejmij je z planu.`

- [ ] **Step 1: Write the failing test.** Build the state with a raw mutator: the device has `din` in a cabinet placed in `spc_a` and its own placement in `spc_b`. Expect `validate(state)` to contain exactly one issue with the new `ruleId` and the subject = device. In the same room there is no warning.
- [ ] **Step 2: Run** and expect FAIL. **Step 3:** implement. **Step 4:** run `npm test` and expect PASS.
- [ ] **Step 5: Commit** `Ostrzezenie: urzadzenie w obudowie z polozeniem w innej sali`.

### Task 4: Format 1.1.0-draft, korpus, ADR

**Files:**
- Modify:
  - `stagewire/src/format.ts`: `CURRENT_FORMAT = '1.1.0-draft'`
  - `stagewire/src/migrations.ts`: new `MIGRATIONS` entry `{ id: 'v1.0-to-v1.1', title: 'Format 1.0 → 1.1 (piętra, sale bez obrysu, przypisanie do sali)', applies: (v) => compareFormat(v, '1.1.0-draft') < 0 && majorOf(v) === 1, to: '1.1.0-draft', up: (j) => j }`. Use the existing comparison function from that file. Also fix the comment about `fixtures/format/` to say the folder is flat.
  - `stagewire/test/helpers.ts`: add `'floors-rooms.json'` to `FIXTURES`
  - `docs/mvp/DECISIONS.md`, `docs/mvp/DOMAIN-MODEL.md`, `CHANGELOG.md`
- Create: `stagewire/fixtures/floors-rooms.json`. It has 2 floors, a room with an outline and 2 without, one assigned device, a cabinet assigned to a room without an outline with a fuse on DIN, and `formatVersion: '1.1.0-draft'`.
- Test: `stagewire/test/migrations.test.ts`

**Interfaces:**
- Produces: format `1.1.0-draft`. A `1.0.0-draft` file opens with `applied = ['v1.0-to-v1.1']` and unchanged data.

- [ ] **Step 1: Write the failing tests:**
  - `1.0.0-draft → 1.1.0-draft bez zmian danych`: `migrateProject(fixture conference-mini)` gives `to === '1.1.0-draft'`, `applied` includes `'v1.0-to-v1.1'`, and the JSON apart from `formatVersion` equals the input (`canonicalStringify`).
  - `legacy-v0` goes through both migrations.
  - The corpus test (the existing loop over `FIXTURES`) covers `floors-rooms.json`.
- [ ] **Step 2: Run** and expect FAIL. **Step 3:** implement and create the fixture. Generate it with a short script through the Store and save it with `canonicalStringify`; do not write it by hand.
- [ ] **Step 4: Documentation:**
  - **ADR-067** „Piętra, sale bez obrysu i lokalizacja obiektu” covers context (service documentation for a building with 3 floors and 7 rooms), the decision (model, `locationOf` rules, invariants, the V-0NN rule, format 1.1), alternatives B and C from the spec, and consequences.
  - **ADR-011:** add the line `**Status:** zastąpiona przez ADR-067 w sprawie lokalizacji; pole zoneId pozostaje w formacie, nieużywane.`
  - **DOMAIN-MODEL:** in the Space section, describe `floorId` and optional `boundary`, add `Floor`, and describe `assignedSpaceId`.
  - **CHANGELOG:** add a „Nieopublikowane” entry.
- [ ] **Step 5: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `Format 1.1.0-draft: migracja, korpus, ADR-067`.

### Task 5: Odporność planu, 3D i PDF na salę bez obrysu

**Files:**
- Modify:
  - `stagewire/src/plan.ts`: `placeMissing` around line 264, plus new `firstDrawnSpace`
  - `stagewire/src/view3d.ts`: `buildScene`
  - `stagewire/src/planPdf.ts`
  - `stagewire/web/plan.ts`: `spaceId()` around line 75, lines around 113, 174, 508 and 527, the room list
  - `stagewire/web/view3d.ts`
- Test: `stagewire/test/multiroom.test.ts` (new `describe` „sala bez obrysu”)

**Interfaces:**
- Consumes: `hasOutline` (Task 1).
- Produces:
  - `firstDrawnSpace(p: Project): Id | undefined` in `plan.ts`. This is the default room everywhere that used to take `Object.keys(p.spaces)[0]`.
  - `buildScene` for a room with no outline returns a scene with an empty floor (no 10×10 m fallback).
  - `plan.placeMissing` on a room with no outline throws `CommandError('Sala nie ma jeszcze obrysu. Narysuj go na planie.')`.

- [ ] **Step 1: Write the failing tests.** Project: a room with no outline added first, then a drawn room.
  - `firstDrawnSpace` = the drawn room.
  - `planDrawList(p)` with and without `relativeTo` does not throw and has no prims with the outline-less room's id.
  - `planPdf` without an explicit room exports the drawn one. For the outline-less one it throws a `CommandError` with the outline message.
  - `buildScene(p, 'spc_none')` has no floor.
  - `placeMissing('spc_none')` throws the message above.
  - `nextFreeOrigin` and V-030 do not throw.
- [ ] **Step 2: Run** and expect FAIL. **Step 3: Implement.**
  - In `web/plan.ts`, skip outline-less rooms in hit-testing and drawing.
  - In the room list, add the suffix ` (bez obrysu)`. Selecting such a room shows `say('Sala „X” nie ma jeszcze obrysu. Rysowanie obrysu istniejącej sali dojdzie w kolejnym etapie.')` and does not change the active room.
  - In `web/view3d.ts`, for an empty scene show the text „Sala nie ma jeszcze obrysu”.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run build:web`. Expected: PASS and a successful build.
- [ ] **Step 5: Commit** `Plan, 3D i PDF pomijaja sale bez obrysu`.
- [ ] **Step 6: PR 1.** Push the branch and open the PR. Its description covers scope, how it was checked (vitest, typecheck, build:web on Linux), and the UI test `node bench/test-multiroom-ui.mjs` or the nearest equivalent as **to run on Windows**. Link the issue.

---

## PR 2: schemat, panel, PDF

### Task 6: Ramki pięter i sal, podpis lokalizacji, układ

**Files:**
- Create: `stagewire/src/roomFrames.ts`
- Modify:
  - `stagewire/src/render/drawlist.ts`: `nodeSize`, `diagramDrawList` (label line)
  - `stagewire/src/groups.ts`: `autoLayout` (lanes floor → room)
  - `stagewire/src/diagramPdf.ts`: frames under `groupFrames`
  - `stagewire/src/migrations.ts`: `UPGRADES` entry
  - `stagewire/web/editor.ts`: `emptyProject` marks the upgrade applied and enables the setting
  - `stagewire/schema/project.schema.json`: `settings.roomFrames: boolean`
- Test: `stagewire/test/roomframes.test.ts`

**Interfaces:**
- Consumes: `locationOf`, `floorsOf` (Tasks 1–2); `DiagramView`, `nodeSize`, `Prim`, `hiddenOnDiagram`, `blockCabOf` (`render/drawlist.ts`).
- Produces:
  - `roomFramesOn(p: Project): boolean`, read from `settings.roomFrames === true`
  - `setRoomFrames(on: boolean): Mutator`
  - `locationLabel(p: Project, id: Id): string | undefined`:
    - format `P{n} · {sala}` plus ` · {obudowa}` or ` · {rack}, U{uStart}`;
    - `n` = 1-based position of the floor in `floorsOf`;
    - a room without a floor has no `P{n} · ` prefix;
    - no location means `undefined`.
  - `roomFrames(p: Project, v: DiagramView): Prim[]`:
    - room frames (dashed line `dash: [6, 3]` if `Prim` supports it; otherwise add that field to `rect` in drawlist and to both backends, `web/canvasBackend.ts` and `web/svgBackend.ts`, and to the PDF);
    - floor frames around the room frames, solid line;
    - captions: room name, and for the floor frame `P{n} · {nazwa piętra}`;
    - ids `rf:<spaceId>` and `ff:<floorId>`.
  - `roomFrameIssues(p: Project, v: DiagramView): { kind: 'foreign-node' | 'overlap'; spaceId: Id; otherId: Id }[]`
  - `UPGRADES` entry `{ id: 'room-frames', title: 'Ramki sal i pięter na schemacie', description: 'Schemat pokazuje ramki pięter i sal oraz lokalizację w każdym bloku. Istniejące grupy „wg sal” zostają; możesz je usunąć w oknie Grupy.', applies: (p) => !roomFramesOn(p) && Object.keys(p.spaces ?? {}).length > 0, apply: (d) => setRoomFrames(true)(d) }`
  - When `roomFramesOn`:
    - `nodeSize` adds `PORT_H` height for nodes with a `locationLabel`;
    - `diagramDrawList` draws the label in the line under the header (`size: 10`, `color: C.text2`).

- [ ] **Step 1: Write the failing tests:**
  - `locationLabel`:
    - device assigned to a room on floor 2 gives `'P2 · Rozdzielnia R2'`;
    - DIN fuse in cabinet RG-2 gives `'P2 · Rozdzielnia R2 · RG-2'`;
    - device in a rack gives `'… · Rack A, U12'`;
    - no location gives `undefined`.
  - `dwie sale „Korytarz” na różnych piętrach` give labels `'P1 · Korytarz'` and `'P2 · Korytarz'` (Review Focus 3).
  - `ramki`:
    - after `autoLayout` the room frames do not overlap (check the rectangles of `rf:` prims pairwise);
    - each floor frame contains its room frames;
    - a room with no nodes has no frame;
    - `roomFrameIssues` is empty.
  - `ręczne przesunięcie bloku do cudzej ramki` (`setNodePositions` into another room's frame) gives `roomFrameIssues` containing `foreign-node`.
  - `wyłączone ramki`: `roomFramesOn` false gives `roomFrames` = `[]`, and `nodeSize` equals today's value.
  - `ulepszenie`: a project with rooms and no setting gives `pendingUpgrades` containing `room-frames`. After `upgradeCmd.apply(['room-frames'])` it returns `roomFramesOn` true (Review Focus 4).
  - `diagramPdf` with frames on produces a PDF containing the room name text (pattern from `test/diagrampdf.test.ts`).
- [ ] **Step 2: Run** and expect FAIL. **Step 3: Implement.**
  - `autoLayout`: when `roomFramesOn`, lanes are floor by floor (`floorsOf` order), within a floor room by room (room name order, `localeCompare` 'pl'), then rooms without a floor, then nodes without a location. Groups do not create lanes in this mode. Add an extra gap between floors (`LANE_GAP * 2`) so the floor frames fit their captions.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Ramki pieter i sal, podpis lokalizacji na schemacie`.

### Task 7: „Przenieś do sali…” z przesunięciem bloków

**Files:**
- Modify: `stagewire/src/roomFrames.ts`
- Test: `stagewire/test/roomframes.test.ts`

**Interfaces:**
- Consumes: `assignCmd.assign` (Task 2), `roomFrames` (Task 6), `setNodePositions` (`src/layout.ts`).
- Produces:
  - `placeBesideRoom(p: Project, v: DiagramView, ids: Id[], spaceId: Id): Record<Id, { x: number; y: number }>`:
    - preserves the relative layout of the moved nodes;
    - target: to the right of the room frame with a 60 px gap, at the top of the frame;
    - for a room with no frame: below the lowest frame or node, with a gap of 90;
    - must not land inside another frame (if it collides, step down by the height of the moved set).
  - `moveToRoom(ids: Id[], spaceId: Id | null, positions: Record<Id, {x:number;y:number}>): Mutator` combines `assignCmd.assign` and `setNodePositions` in one mutator.

- [ ] **Step 1: Write the failing tests:**
  - after `moveToRoom` with `placeBesideRoom`, `roomFrameIssues` is empty and `locationOf` = the target room;
  - a single `store.undo()` restores both the assignment and the positions (Review Focus 5);
  - two blocks keep their relative offset.
- [ ] **Step 2: Run** and expect FAIL. **Step 3:** implement. **Step 4:** run `npm test` and expect PASS.
- [ ] **Step 5: Commit** `Przenies do sali: przypisanie i przesuniecie bloku w jednym kroku`.

### Task 8: Lokalizacja szafy w PDF szafy

**Files:**
- Modify: `stagewire/src/cabinetPdf.ts:61` (page subtitle)
- Test: `stagewire/test/cabinetpdf.test.ts`

**Interfaces:**
- Consumes: `locationLabel` (Task 6), for the cabinet id.
- Produces: subtitle `${label} · ${projectName}…`. With no location, the subtitle stays as it is today.

- [ ] **Step 1: Write the failing test.** A cabinet assigned to room „Rozdzielnia R2” on floor 2: the PDF text contains `P2 · Rozdzielnia R2`. Use the existing method of reading PDF text from `cabinetpdf.test.ts`.
- [ ] **Step 2: Run** and expect FAIL. **Step 3:** implement. **Step 4:** run `npm test` and expect PASS.
- [ ] **Step 5: Commit** `PDF szafy podaje lokalizacje szafy`.

### Task 9: Interfejs — panel „Sale i piętra”, pole „Sala”, przełącznik, eksport

**Files:**
- Create: `stagewire/web/roomsUi.ts`, `stagewire/bench/test-rooms-ui.mjs` (modelled on `bench/test-libbrowser-ui.mjs`)
- Modify:
  - `stagewire/web/editor.ts`: toolbar button, `renderProps`, `renderCabinetBlockProps`, drawing `roomFrames` under the group frames, `b-din`-style toggle button for frames, PDF export
  - `stagewire/web/groupUi.ts`: hide `#g-rooms` when `roomFramesOn`
  - `stagewire/web/editor.html` or the toolbar markup next to `b-groups`

**Interfaces:**
- Consumes: `floorCmd`, `plan.addRoom`, `plan.setSpaceFloor`, `plan.removeSpace`, `assignCmd`, `locationOf`, `locationLabel`, `roomFramesOn`, `setRoomFrames`, `roomFrames`, `roomFrameIssues`, `placeBesideRoom`, `moveToRoom`.
- Produces:
  - `createRoomsUi(ctx: { store: Store; say(m: string): void; changed(): void; view(): DiagramView }): { open(): void }`
  - Window layout follows `web/groupUi.ts` (HTML strings, `esc`, `run(label, mutator)`).

Behaviour (copy verbatim):
- **Window „Sale i piętra”:**
  - Sections per floor in `floorsOf` order, plus a section „Bez piętra”.
  - Per floor: name (editable), ▲/▼, „Usuń piętro” (confirmation: „Usunąć piętro „X”? Sale zostaną bez piętra.”).
  - Per room: name, floor selection, number of assigned objects, „Usuń salę” (confirmation as for removing a room on the plan).
  - Buttons: „+ Piętro”, „+ Sala”.
- **Object list in the same window:**
  - Checkboxes, a „Szukaj…” filter, a „Sala” column with `locationLabel` or „—”.
  - Action „Przenieś zaznaczone do sali…” (room list grouped by floor, plus „Bez sali”). It runs `moveToRoom` with `placeBesideRoom`.
  - Objects standing on the plan or mounted are disabled, with a tooltip: „Stoi na planie: przenieś na planie” or „W szafie RG-2: lokalizacja szafy”.
- **Properties panel** (device, and cabinet as a block): „Sala” field. Disabled with the suffix „stoi na planie” or „lokalizacja szafy RG-2” according to `locationOf().via`.
- **Toggle button** „Ramki sal: wł./wył.”, which dispatches `setRoomFrames`.
- **Diagram PDF export:** if `roomFrameIssues` is non-empty, confirm first: „Na schemacie są bloki poza ramką swojej sali albo nachodzące ramki. Uporządkuj schemat albo popraw ręcznie. Eksportować mimo to?”

- [ ] **Step 1:** implement `web/roomsUi.ts` and the `editor.ts` hooks.
- [ ] **Step 2: Run** `npm run typecheck && npm run build:web`. Expected: success.
- [ ] **Step 3:** write `bench/test-rooms-ui.mjs`: add a floor and a room, assign 2 devices through the window, check the label in the properties panel, toggle frames. It **does not run on Linux**: mark it in the PR as to run on Windows.
- [ ] **Step 4:** run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `Okno Sale i pietra, pole Sala, przelacznik ramek`.
- [ ] **Step 6: PR 2.** Description: scope, Linux checks (vitest, typecheck, build:web), and on Windows `node bench/test-rooms-ui.mjs` plus a manual pass: build the 7 rooms on 3 floors, export the diagram PDF and the cabinet PDF.

---

## PR 3: zaznaczanie wielu bloków (etap 1b)

### Task 10: Zaznaczanie wielu bloków na schemacie

**Files:**
- Modify: `stagewire/src/roomFrames.ts` (pure helper), `stagewire/web/editor.ts` (`selectedNode` → set, Ctrl+click, box select, group drag, „Przenieś do sali…” on the selection)
- Create: `stagewire/bench/test-multiselect-ui.mjs`
- Test: `stagewire/test/roomframes.test.ts`

**Interfaces:**
- Consumes: `placeBesideRoom`, `moveToRoom` (Task 7), `setNodePositions`, `nodeSize`.
- Produces:
  - `nodesInRect(p: Project, v: DiagramView, r: { x0: number; y0: number; x1: number; y1: number }): Id[]`, which returns nodes **fully** inside the rectangle and only visible ones (`hiddenOnDiagram`).
  - In the editor:
    - `selectedNodes: Set<Id>`; the existing `selectedNode` is the last clicked one, for the properties panel;
    - the properties panel with more than one selected shows „Zaznaczono N bloków” and the „Przenieś do sali…” button;
    - group drag = one `setNodePositions` with all moves (one undo step);
    - Esc clears the selection.
  - The selection is not saved to the file.

- [ ] **Step 1: Write the failing test** for `nodesInRect`: a block partly inside is not returned, a fully inside one is, and a DIN fuse hidden in a block is not.
- [ ] **Step 2: Run** and expect FAIL. **Step 3:** implement the helper and the editor. **Step 4:** run `npm test && npm run typecheck && npm run build:web` and expect PASS.
- [ ] **Step 5:** write `bench/test-multiselect-ui.mjs` (Ctrl+click on 2 blocks, box select, drag, undo), to run on Windows.
- [ ] **Step 6: Commit** `Zaznaczanie wielu blokow na schemacie`, **PR 3** with the same check sections.
