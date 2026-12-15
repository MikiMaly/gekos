-- 0010_mister_settings: nastavení automatického rosiče se mění v hubu
-- (karta Mlžení), ne v kódu. Jeden řádek id = 1; dokud chybí, platí výchozí
-- hodnoty z functions/_lib/mister.ts (06:00 / 14:00 / 22:00, 45 s).
-- Stejnou tabulku si za běhu zakládá i functions/api/geckos/mister.ts.
CREATE TABLE IF NOT EXISTS mister_settings (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  enabled      INTEGER NOT NULL,
  interval_min INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  start_hhmm   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL
);
