// Fáze světla gekonů z Home Assistanta.
//
// Směr dat je schválně HA → hub: automatizace v HA posílá stav snímače
// sensor.svetlo_gekonu_faze na POST /api/geckos/light/report s vlastním
// tokenem, hub si ho uloží a dashboard čte GET /api/geckos/light. Hub tak
// nepotřebuje žádný přístup do HA (dlouhodobý token HA má plná práva i pro
// ne-admin účet) a Access před ha.mmaly.cz zůstává jen pro lidi.
//
// Token: v Pages je jen jeho SHA-256 (GECKOS_LIGHT_TOKEN_SHA256), samotný
// token zná jen HA (secrets.yaml). Umí jedinou věc — přepsat tenhle řádek.
//
// Snímač se počítá z časového plánu v aplikaci Sinkor, ne ze změřeného stavu
// světla — UI to musí říkat.

import type { Env } from './env';

// HA posílá každých 5 minut a při každé změně fáze. Po dvou vynechaných
// hlášeních (a kousku rezervy) považuju údaj za zastaralý.
export const LIGHT_STALE_AFTER_MIN = 12;

export interface LightPlan {
  faze: string;
  faze_od: string;          // HH:MM
  faze_cislo: number;
  dalsi_faze: string;
  dalsi_od: string;         // HH:MM
  prubeh_prechodu_pct: number;
  r: number;                // 0–100 %
  g: number;
  b: number;
  w: number;
}

// Jeden bod časového plánu (tabulka z gekoni_svetlo.jinja v HA). Mezi body
// se světlo plynule přelévá, takže bod = začátek fáze.
export interface LightPoint {
  od: string;               // HH:MM
  faze: string;
  r: number;
  g: number;
  b: number;
  w: number;
}

export type LightStatus = 'ok' | 'stale' | 'unavailable' | 'never';

export interface LightResponse {
  status: LightStatus;
  state: string | null;
  plan: LightPlan | null;
  schedule: LightPoint[] | null;
  received_at: string | null;
  stale_after_min: number;
}

let ready: Promise<void> | null = null;

// Stejná tabulka je v migrations/0009_light_phase.sql. Tady jen pro případ,
// že migrace na produkci ještě neproběhla (hub moduly to dělají stejně).
export function ensureLightTable(env: Env): Promise<void> {
  if (!ready) {
    ready = env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS gecko_light (
         id          INTEGER PRIMARY KEY CHECK (id = 1),
         state       TEXT NOT NULL,
         plan        TEXT,
         received_at TEXT NOT NULL
       )`
    )
      .run()
      // Sloupec schedule přibyl později (produkční tabulka vznikla bez něj). ALTER na tabulce, která
      // ho už má, spadne na „duplicate column" — to je v pořádku.
      .then(() =>
        env.DB.prepare('ALTER TABLE gecko_light ADD COLUMN schedule TEXT')
          .run()
          .catch((e) => {
            if (!/duplicate column/i.test(String(e))) throw e;
          })
      )
      .then(() => undefined)
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

// Řídicí znaky pryč, bílé znaky na jednu mezeru, délkový strop.
const clean = (v: unknown, max: number): string =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const intIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= min && r <= max ? r : null;
};

/** Z toho, co poslal HA, vybere jen známá pole. Cokoli neplatného → null. */
export function sanitizePlan(raw: unknown): LightPlan | null {
  let obj = raw;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const p = obj as Record<string, unknown>;

  const faze = clean(p.faze, 80);
  const dalsi_faze = clean(p.dalsi_faze, 80);
  const faze_od = clean(p.faze_od, 5);
  const dalsi_od = clean(p.dalsi_od, 5);
  const faze_cislo = intIn(p.faze_cislo, 1, 99);
  const prubeh = intIn(p.prubeh_prechodu_pct, 0, 100);
  const [r, g, b, w] = [p.r, p.g, p.b, p.w].map((x) => intIn(x, 0, 100));

  if (!faze || !dalsi_faze || !HHMM.test(faze_od) || !HHMM.test(dalsi_od)) return null;
  if (faze_cislo === null || prubeh === null || r === null || g === null || b === null || w === null) {
    return null;
  }
  return { faze, faze_od, faze_cislo, dalsi_faze, dalsi_od, prubeh_prechodu_pct: prubeh, r, g, b, w };
}

/**
 * Tabulka plánu z HA: seznam [HH:MM, R, G, B, W, název] (nebo objektů se
 * stejnými poli). Neplatné body vypadnou, výsledek je seřazený podle času.
 */
export function sanitizeSchedule(raw: unknown): LightPoint[] | null {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const out: LightPoint[] = [];
  for (const item of list.slice(0, 48)) {
    const o = Array.isArray(item)
      ? { od: item[0], r: item[1], g: item[2], b: item[3], w: item[4], faze: item[5] }
      : (item as Record<string, unknown> | null);
    if (!o || typeof o !== 'object') continue;
    const od = clean(o.od, 5);
    const faze = clean(o.faze, 80);
    const [r, g, b, w] = [o.r, o.g, o.b, o.w].map((x) => intIn(x, 0, 100));
    if (!HHMM.test(od) || !faze || r === null || g === null || b === null || w === null) continue;
    out.push({ od, faze, r, g, b, w });
  }
  out.sort((a, b) => a.od.localeCompare(b.od));
  return out.length ? out : null;
}

/** Stavy, kterými HA říká „hodnotu nemám". */
export function isUnavailableState(state: string): boolean {
  return state === '' || state === 'unavailable' || state === 'unknown' || state === 'none';
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Porovnání bez předčasného konce (délka hexu je u SHA-256 vždy stejná). */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
