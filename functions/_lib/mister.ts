// Nastavení automatického rosiče — čistá logika bez D1, sdílí ji UI,
// Pages Functions (functions/api/geckos/mister.ts) i cron worker
// (cron/src/index.ts importuje tenhle soubor přímo, bundluje ho wrangler).
//
// Nastavení se mění v hubu (karta Mlžení → ozubené kolo), uložené je v D1
// v tabulce mister_settings (jeden řádek id = 1). Dřív to byly konstanty
// AUTO_MISTER v kódu a změna znamenala nový deploy.
//
// Cykly jsou v pražském čase na hodinách (jako časovač rosiče): začátek
// start_hhmm a pak každých interval_min, interval musí dělit 24 h, aby každý
// den vyšly stejné časy. Zápis do historie je podle nastavení, ne měření.

export interface MisterSettings {
  enabled: boolean;
  interval_min: number;
  duration_sec: number;
  start_hhmm: string;          // HH:MM Praha, jeden z cyklů
  updated_at: string | null;
}

export type MisterSlot = 'rano' | 'vecer' | 'nahodne';

export interface MisterCycle {
  hhmm: string;
  minute_of_day: number;
  part: MisterSlot;
}

// Od kdy rosič visí v teráriu (před tím se v historii nic automatického
// nezapisuje). Nastavením se nemění.
export const MISTER_SINCE = '2026-06-01';

// Stav před zavedením nastavení: 06:00 / 14:00 / 22:00, 45 s.
export const DEFAULT_MISTER: MisterSettings = {
  enabled: true,
  interval_min: 480,
  duration_sec: 45,
  start_hhmm: '06:00',
  updated_at: null,
};

// Intervaly, které dělí den beze zbytku (minuty).
export const MISTER_INTERVALS = [30, 60, 90, 120, 180, 240, 360, 480, 720, 1440] as const;
export const MISTER_MAX_DURATION_SEC = 900;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const LOGICAL_DAY_START_MIN = 4 * 60;

const pad = (n: number) => String(n).padStart(2, '0');
const toHhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** Řádek z D1 (nebo cokoli jiného) → platné nastavení; co nesedí, vezme z výchozího. */
export function misterFromRow(row: Record<string, unknown> | null | undefined): MisterSettings {
  if (!row) return { ...DEFAULT_MISTER };
  const interval = Number(row.interval_min);
  const duration = Number(row.duration_sec);
  const start = String(row.start_hhmm ?? '');
  return {
    enabled: row.enabled === 1 || row.enabled === true,
    interval_min: (MISTER_INTERVALS as readonly number[]).includes(interval) ? interval : DEFAULT_MISTER.interval_min,
    duration_sec:
      Number.isInteger(duration) && duration >= 1 && duration <= MISTER_MAX_DURATION_SEC
        ? duration
        : DEFAULT_MISTER.duration_sec,
    start_hhmm: HHMM.test(start) ? start : DEFAULT_MISTER.start_hhmm,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
  };
}

/** Kontrola vstupu z formuláře. Vrací nastavení, nebo text chyby. */
export function parseMisterInput(raw: unknown): Omit<MisterSettings, 'updated_at'> | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Neplatný požadavek.';
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled !== 'boolean') return 'Chybí, jestli rosič běží.';
  const interval = Number(r.interval_min);
  if (!(MISTER_INTERVALS as readonly number[]).includes(interval)) return 'Interval musí dělit den beze zbytku.';
  const duration = Number(r.duration_sec);
  if (!Number.isInteger(duration) || duration < 1 || duration > MISTER_MAX_DURATION_SEC) {
    return `Délka cyklu musí být 1–${MISTER_MAX_DURATION_SEC} s.`;
  }
  const start = String(r.start_hhmm ?? '');
  if (!HHMM.test(start)) return 'Čas cyklu musí být ve tvaru HH:MM.';
  return { enabled: r.enabled, interval_min: interval, duration_sec: duration, start_hhmm: start };
}

/**
 * Cykly jednoho dne seřazené podle logického dne (od 04:00), se slotem do historie:
 * první cyklus mezi 04:00–12:00 = ráno, poslední mezi 18:00–24:00 = večer
 * (když tam žádný není, poslední po půlnoci do 04:00),
 * ostatní náhodné. Pro 06/14/22 to dá ráno / náhodné / večer jako dřív.
 */
export function misterCycles(s: Pick<MisterSettings, 'interval_min' | 'start_hhmm'>): MisterCycle[] {
  const [h, m] = s.start_hhmm.split(':').map(Number);
  const start = h * 60 + m;
  const mins: number[] = [];
  for (let t = start % s.interval_min; t < 1440; t += s.interval_min) mins.push(t);
  const logical = (x: number) => (x - LOGICAL_DAY_START_MIN + 1440) % 1440;
  mins.sort((a, b) => logical(a) - logical(b));

  const cycles: MisterCycle[] = mins.map((x) => ({ hhmm: toHhmm(x), minute_of_day: x, part: 'nahodne' }));
  const isMorning = (x: number) => x >= 4 * 60 && x < 12 * 60;
  const morning = cycles.find((c) => isMorning(c.minute_of_day));
  if (morning) morning.part = 'rano';
  // Večer = poslední cyklus 18–24 h; jen když žádný není, poslední po půlnoci (do 4 h).
  const rev = [...cycles].reverse();
  const evening =
    rev.find((c) => c.minute_of_day >= 18 * 60) ?? rev.find((c) => c.minute_of_day < 4 * 60);
  if (evening) evening.part = 'vecer';
  return cycles;
}

/**
 * Cykly, které začaly v posledních windowMin minutách před (Praha) hour:minute,
 * včetně té minuty. Vrací, kolik minut zpátky byly — cron si z toho spočítá čas.
 * Přes půlnoc funguje (rozdíl modulo den).
 */
export function cyclesInWindow(
  s: Pick<MisterSettings, 'interval_min' | 'start_hhmm'>,
  hour: number,
  minute: number,
  windowMin: number
): { cycle: MisterCycle; minutesAgo: number }[] {
  const now = hour * 60 + minute;
  return misterCycles(s)
    .map((cycle) => ({ cycle, minutesAgo: (now - cycle.minute_of_day + 1440) % 1440 }))
    .filter((x) => x.minutesAgo < windowMin);
}

/** Lidsky: „8 h", „90 min", „1 h 30 min". */
export function formatInterval(min: number): string {
  if (min % 60 === 0) return `${min / 60} h`;
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Časy cyklů pro text v UI; když jich je moc, jen první a poslední. */
export function formatCycleTimes(cycles: MisterCycle[]): string {
  const t = cycles.map((c) => c.hhmm.replace(/^0(\d)/, '$1'));
  return t.length <= 6 ? t.join(' · ') : `${t[0]} · ${t[1]} … ${t[t.length - 1]}`;
}
