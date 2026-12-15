// POST /api/geckos/light/report — HA sem posílá stav snímače
// sensor.svetlo_gekonu_faze (automatizace + rest_command v HA).
//
// Ověření: Authorization: Bearer <token>, porovnává se SHA-256 tokenu
// s GECKOS_LIGHT_TOKEN_SHA256. Session se tu nepoužívá, hubovský middleware
// cestu pouští přes TOKEN_PATHS. Token umí jen přepsat jeden řádek
// gecko_light, nic jiného v gekos ani v hubu.
//
// Tělo JSON: { "state": "<stav snímače>", "plan": { …atribut plan… },
//             "schedule": [["08:15", R, G, B, W, "tma"], …] }
// (plan a schedule smí být i JSON řetězce). Uloží se jen známá pole,
// viz sanitizePlan a sanitizeSchedule. Schedule je nepovinný.

import type { Env } from '../../../_lib/env';
import { ensureLightTable, sameHex, sanitizePlan, sanitizeSchedule, sha256Hex } from '../../../_lib/light';

const MAX_BODY = 8 * 1024;

const forbidden = () => Response.json({ error: 'forbidden' }, { status: 403 });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const expected = (env.GECKOS_LIGHT_TOKEN_SHA256 ?? '').trim().toLowerCase();
  const auth = request.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!/^[0-9a-f]{64}$/.test(expected) || !token || token.length > 200) return forbidden();
  if (!sameHex(await sha256Hex(token), expected)) return forbidden();

  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) {
    return Response.json({ error: 'too_large' }, { status: 413 });
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: 'too_large' }, { status: 413 });

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return Response.json({ error: 'bad_json' }, { status: 400 });
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return Response.json({ error: 'bad_body' }, { status: 400 });
  }
  const body = raw as { state?: unknown; plan?: unknown; schedule?: unknown };
  const state = String(body.state ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  // Neplatný plán neodmítám: i „snímač nemá hodnotu" je zpráva, kterou má
  // dashboard ukázat. GET z plan = null udělá status 'unavailable'.
  const plan = sanitizePlan(body.plan);
  const schedule = sanitizeSchedule(body.schedule);

  await ensureLightTable(env);
  await env.DB.prepare(
    `INSERT INTO gecko_light (id, state, plan, schedule, received_at) VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET state = excluded.state, plan = excluded.plan, schedule = excluded.schedule,
                                   received_at = excluded.received_at`
  )
    .bind(state, plan ? JSON.stringify(plan) : null, schedule ? JSON.stringify(schedule) : null, new Date().toISOString())
    .run();

  return Response.json({ ok: true, plan_ok: plan !== null, schedule_points: schedule?.length ?? 0 });
};
