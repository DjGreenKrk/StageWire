// Wspólne flagi Edge dla testów interfejsu.
// Windows wykrywa zasłonięte okna i Edge dławi wtedy requestAnimationFrame i timery (ok. 1 klatka/s):
// testy zależne od klatek zwalniały kilkadziesiąt razy, a pomiary czasu (np. otwarcie kreatora) wychodziły fałszywie.
// Zdarza się to w CI (windows-latest) i lokalnie, gdy okno testu jest pod innym oknem.
export const EDGE_ARGS = [
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
];
