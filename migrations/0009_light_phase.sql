-- 0009_light_phase: fáze světla gekonů, kterou posílá Home Assistant
-- (snímač sensor.svetlo_gekonu_faze, počítaný z časového plánu v aplikaci
-- Sinkor). Jediný řádek id = 1, přepisuje ho POST /api/geckos/light/report.
--
--   state        stav snímače (název fáze, případně unavailable/unknown)
--   plan         JSON s vybranými poli atributu plan (viz functions/_lib/light.ts)
--   schedule     JSON s celou tabulkou plánu [{od, faze, r, g, b, w}] (přidáno týž den)
--   received_at  kdy hub hlášení přijal (ISO, UTC)
--
-- Stejnou tabulku si za běhu zakládá i ensureLightTable (sloupec schedule
-- přidává ALTEREM do tabulky z první verze), proto IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS gecko_light (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  state       TEXT NOT NULL,
  plan        TEXT,
  schedule    TEXT,
  received_at TEXT NOT NULL
);
