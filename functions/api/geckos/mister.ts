// GET/PUT /api/geckos/mister — nastavení automatického rosiče.
// Logika (cykly, sloty, kontrola vstupu) je ve functions/_lib/mister.ts,
// cron worker čte stejnou tabulku a podle ní zapisuje cykly do historie.

import type { Env } from '../../_lib/env';
import { misterCycles, misterFromRow, parseMisterInput, type MisterSettings } from '../../_lib/mister';

let ready: Promise<unknown> | null = null;

// Stejná tabulka je v migrations/0010_mister_settings.sql; tady pro případ,
// že migrace na produkci ještě neproběhla.
function ensureTable(env: Env) {
  if (!ready) {
    ready = env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS mister_settings (
         id           INTEGER PRIMARY KEY CHECK (id = 1),
         enabled      INTEGER NOT NULL,
         interval_min INTEGER NOT NULL,
         duration_sec INTEGER NOT NULL,
         start_hhmm   TEXT    NOT NULL,
         updated_at   TEXT    NOT NULL
       )`
    )
      .run()
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

export async function loadMister(env: Env): Promise<MisterSettings> {
  await ensureTable(env);
  const row = await env.DB.prepare(`SELECT * FROM mister_settings WHERE id = 1`).first();
  return misterFromRow(row);
}

const respond = (s: MisterSettings) => Response.json({ settings: s, cycles: misterCycles(s) });

export const onRequestGet: PagesFunction<Env> = async ({ env }) => respond(await loadMister(env));

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: 'Neplatný JSON.' }, { status: 400 });
  }
  const input = parseMisterInput(raw);
  if (typeof input === 'string') return Response.json({ error: input }, { status: 400 });

  await ensureTable(env);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO mister_settings (id, enabled, interval_min, duration_sec, start_hhmm, updated_at)
     VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, interval_min = excluded.interval_min,
       duration_sec = excluded.duration_sec, start_hhmm = excluded.start_hhmm, updated_at = excluded.updated_at`
  )
    .bind(input.enabled ? 1 : 0, input.interval_min, input.duration_sec, input.start_hhmm, now)
    .run();
  return respond({ ...input, updated_at: now });
};
