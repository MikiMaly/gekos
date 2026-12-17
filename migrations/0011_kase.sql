-- 0011_kase: nové jídlo „kaše". SQLite neumí změnit CHECK, takže se tabulka
-- care_events přestaví (data i id zůstávají). Nikdo na ni neodkazuje cizím klíčem.

CREATE TABLE care_events_new (
  id        INTEGER PRIMARY KEY,
  gecko_id  INTEGER NOT NULL REFERENCES geckos(id),
  ts        TEXT    NOT NULL,
  category  TEXT    NOT NULL CHECK(category IN ('cvrcci','banan','kase','antib','mast')),
  count     INTEGER NOT NULL DEFAULT 1 CHECK(count > 0),
  note      TEXT
);

INSERT INTO care_events_new (id, gecko_id, ts, category, count, note)
  SELECT id, gecko_id, ts, category, count, note FROM care_events;

DROP TABLE care_events;
ALTER TABLE care_events_new RENAME TO care_events;

CREATE INDEX idx_events_gecko_ts    ON care_events(gecko_id, ts DESC);
CREATE INDEX idx_events_category_ts ON care_events(category, ts DESC);
