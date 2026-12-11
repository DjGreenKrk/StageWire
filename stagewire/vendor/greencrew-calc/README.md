# greencrew-calc (przypięty silnik obliczeń)

Wspólny silnik obliczeń zasilania z repozytorium StageCalc (`packages/greencrew_calc`, ADR-070 tutaj, ADR-040 w StageCalc). Licencja: PolyForm Shield 1.0.0 (ta sama rodzina produktów).

- `greencrew_calc.js` — wynik `dart run tool/build_js.dart` w pakiecie; wersja, SHA-256 i commit źródła w `greencrew_calc.json`.
- `greencrew_calc.mjs` — to samo opakowane w moduł ES (`node scripts/wrap-calc.mjs`); bez `eval`, zgodne z CSP Tauri.
- `test-vectors/` — kopia wspólnych wektorów z pakietu; `test/powerCalc.test.ts` sprawdza na nich silnik i SHA-256.

Aktualizacja silnika: zbudować w StageCalc, skopiować `greencrew_calc.js`, `greencrew_calc.json` (uzupełnić `sourceCommit`) i `test-vectors/`, uruchomić `node scripts/wrap-calc.mjs`, opisać w PR różnice wyników na wektorach.
