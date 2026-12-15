// GET /api/geckos/light — poslední fáze světla gekonů, kterou poslal HA.
// Popis toku a tokenu je ve functions/_lib/light.ts.
//
// Nikdy nevrací 5xx kvůli HA: když HA mlčí nebo snímač nemá hodnotu, odpověď
// je 200 se status 'stale' / 'unavailable' / 'never' a UI to ukáže v kartě.

import type { Env } from '../../../_lib/env';
import {
  ensureLightTable,
  isUnavailableState,
  LIGHT_STALE_AFTER_MIN,
  sanitizePlan,
  sanitizeSchedule,
  type LightResponse,
} from '../../../_lib/light';

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  await ensureLightTable(env);
  const row = await env.DB.prepare(
    `SELECT state, plan, schedule, received_at FROM gecko_light WHERE id = 1`
  ).first<{ state: string; plan: string | null; schedule: string | null; received_at: string }>();

  const out: LightResponse = {
    status: 'never',
    state: null,
    plan: null,
    schedule: null,
    received_at: null,
    stale_after_min: LIGHT_STALE_AFTER_MIN,
  };
  if (row) {
    out.state = row.state;
    out.plan = sanitizePlan(row.plan);
    out.schedule = sanitizeSchedule(row.schedule);
    out.received_at = row.received_at;
    const ageMin = (Date.now() - Date.parse(row.received_at)) / 60000;
    if (isUnavailableState(row.state) || !out.plan) out.status = 'unavailable';
    else if (!(ageMin <= LIGHT_STALE_AFTER_MIN)) out.status = 'stale';
    else out.status = 'ok';
  }
  return Response.json(out, { headers: { 'Cache-Control': 'no-store' } });
};
