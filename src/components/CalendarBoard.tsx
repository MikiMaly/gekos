import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, ChevronLeft, ChevronRight, Droplet } from 'lucide-react';
import type { CareCategory, CareEvent, Gecko, MistingEvent } from '../lib/types';
import { api } from '../lib/api';
import { CATEGORY_LABELS, PART_OF_DAY_LABELS, formatDuration, formatTime } from '../lib/format';
import { pragueLogicalDateString, pragueLogicalDayRange } from '../lib/time';

const DAY_NAMES = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

const CATEGORY_EMOJI: Record<CareCategory, string> = {
  cvrcci: '🦗',
  banan: '🍌',
  kase: '🥣',
  antib: '💊',
  mast: '🧴',
};

const CATEGORY_ORDER: CareCategory[] = ['cvrcci', 'banan', 'kase', 'antib', 'mast'];

type Band = 'top' | 'mid' | 'bot';

// Rozdělení dne na 3 pásy. Logický den začíná v 04:00, takže "ráno" pásmo
// pokrývá 04-12 (kde rano misting v 09:00 padne do top), midday 12-20 (kam
// dáme náhodné odpolední), večer 20-04 (kam padne vecer 22:00 i náhodné
// pozdě v noci, které logicky stále patří k tomuhle dni).
function hourBand(ts: string): Band {
  const d = new Date(ts);
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    hour: '2-digit',
    hour12: false,
  });
  const h = Number(fmt.formatToParts(d).find((p) => p.type === 'hour')!.value);
  const logicalH = (h - 4 + 24) % 24;
  if (logicalH < 8) return 'top';
  if (logicalH < 16) return 'mid';
  return 'bot';
}

function pragueYmd(ts: string): string {
  return pragueLogicalDateString(new Date(ts));
}

// Rosič rosí každý den, takže kdyby se auto zápisy kreslily stejně jako ruční,
// měla by každá buňka tři kapky a kalendář by o mlžení přestal říkat cokoli.
// Auto kapky proto kreslím zašedle, ruční zůstávají akvamarínové a vyčnívají.
// Kapka je ikona, ne emoji — emoji si barvu z CSS nebere, takže by obě
// varianty vypadaly stejně.
type MistMark = 'none' | 'auto' | 'manual';

function strongerMark(current: MistMark, source: MistingEvent['source']): MistMark {
  if (current === 'manual' || source === 'manual') return 'manual';
  return 'auto';
}

const MIST_CLASS: Record<Exclude<MistMark, 'none'>, string> = {
  manual: 'text-aqua',
  auto: 'text-muted-foreground/45',
};

function Drop({ className = '' }: { className?: string }) {
  return <Droplet className={'inline w-3 h-3 ' + className} fill="currentColor" strokeWidth={0} aria-hidden />;
}

interface CellData {
  rano: MistMark;
  vecer: MistMark;
  nahodneByBand: Record<Band, { auto: number; manual: number }>;
  // band → gecko_id → set of categories that gecko got in this band
  foodByBand: Record<Band, Record<number, Set<CareCategory>>>;
}

function emptyCell(): CellData {
  return {
    rano: 'none',
    vecer: 'none',
    nahodneByBand: {
      top: { auto: 0, manual: 0 },
      mid: { auto: 0, manual: 0 },
      bot: { auto: 0, manual: 0 },
    },
    foodByBand: { top: {}, mid: {}, bot: {} },
  };
}

// reloadKey: dashboard sem posílá svoje data, aby se kalendář přenačetl
// po každém kliku na kartě gekona nebo v mlžení — jinak zápis ukázal jen
// karta a kalendář až po obnovení stránky.
export default function CalendarBoard({ reloadKey }: { reloadKey?: unknown } = {}) {
  // Výchozí měsíc podle logického dne — 1. v 01:00 je pořád poslední den
  // minulého měsíce a ten má být vidět.
  const [todayY, todayM] = pragueLogicalDateString().split('-').map(Number);
  const [year, setYear] = useState(todayY);
  const [month, setMonth] = useState(todayM);

  const [geckos, setGeckos] = useState<Gecko[]>([]);
  const [careEvents, setCareEvents] = useState<CareEvent[]>([]);
  const [mistingEvents, setMistingEvents] = useState<MistingEvent[]>([]);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const grid = useMemo(() => buildMonthGrid(year, month), [year, month]);

  const load = useCallback(async () => {
    // Stahuju celou mřížku včetně dnů sousedních měsíců, ne jen měsíc.
    // Hranice jsou logické dny (od 04:00), stejně jako řazení do buněk.
    const start = pragueLogicalDayRange(grid[0]).start;
    const end = pragueLogicalDayRange(grid[grid.length - 1]).end;
    const [gList, mList] = await Promise.all([
      api.geckos.list(),
      api.misting.list({ from: start, to: end }),
    ]);
    setGeckos(gList.geckos);
    setMistingEvents(mList.events);

    const careLists = await Promise.all(
      gList.geckos.map((g) =>
        api.geckos.events.list(g.slug as Gecko['slug'], { from: start, to: end })
      )
    );
    setCareEvents(careLists.flatMap((r) => r.events));
  }, [grid, reloadKey]);

  useEffect(() => {
    load();
  }, [load]);

  const careByDay = useMemo(() => {
    const map: Record<string, CareEvent[]> = {};
    for (const ev of careEvents) {
      const k = pragueYmd(ev.ts);
      (map[k] ??= []).push(ev);
    }
    return map;
  }, [careEvents]);

  const mistingByDay = useMemo(() => {
    const map: Record<string, MistingEvent[]> = {};
    for (const ev of mistingEvents) {
      const k = pragueYmd(ev.ts);
      (map[k] ??= []).push(ev);
    }
    return map;
  }, [mistingEvents]);

  // Per den: spočítej rano/vecer/nahodne sloty + food per band per gecko.
  const cellsData = useMemo(() => {
    const m: Record<string, CellData> = {};
    for (const ev of mistingEvents) {
      const k = pragueYmd(ev.ts);
      const c = (m[k] ??= emptyCell());
      if (ev.part_of_day === 'rano') c.rano = strongerMark(c.rano, ev.source);
      else if (ev.part_of_day === 'vecer') c.vecer = strongerMark(c.vecer, ev.source);
      else c.nahodneByBand[hourBand(ev.ts)][ev.source] += 1;
    }
    for (const ev of careEvents) {
      const k = pragueYmd(ev.ts);
      const c = (m[k] ??= emptyCell());
      const band = hourBand(ev.ts);
      ((c.foodByBand[band][ev.gecko_id] ??= new Set<CareCategory>())).add(ev.category);
    }
    return m;
  }, [careEvents, mistingEvents]);

  const geckoById = useMemo(() => {
    const m: Record<number, Gecko> = {};
    for (const g of geckos) m[g.id] = g;
    return m;
  }, [geckos]);

  const navMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    setMonth(m);
    setYear(y);
    setSelectedDay(null);
  };

  return (
    <div className="xl:flex-1 xl:min-h-0 xl:flex xl:flex-col">
      <header className="flex items-center justify-center gap-3 mb-1">
        <button onClick={() => navMonth(-1)} className="hub-btn hub-btn-quiet hub-btn-icon" aria-label="Předchozí měsíc">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <h2 className="hub-title hub-num text-2xl min-w-[7ch] text-center">{month}/{year}</h2>
        <button onClick={() => navMonth(1)} className="hub-btn hub-btn-quiet hub-btn-icon" aria-label="Další měsíc">
          <ChevronRight className="w-4 h-4" />
        </button>
      </header>

      <div className="grid grid-cols-7 gap-1 hub-label mb-0.5">
        {DAY_NAMES.map((d) => (
          <div key={d} className="text-center py-1">{d}</div>
        ))}
      </div>
      {/* Na xl mřížka zabere zbytek výšky okna (dashboard je flex sloupec na
          výšku obrazovky) a řádky se rozdělí rovným dílem — vejde se to na
          Full HD bez scrollování, ať jsou karty gekonů nad ním jakkoli vysoké. */}
      <div className="grid grid-cols-7 gap-1 xl:flex-1 xl:min-h-[16rem] xl:auto-rows-fr">
        {grid.map((cell) => {
          const day = Number(cell.slice(-2));
          // Dny předchozího/dalšího měsíce na okrajích mřížky — se vším
          // všudy, jen ztlumené, ať je hned vidět, kde měsíc začíná a končí.
          const outside = Number(cell.slice(5, 7)) !== month;
          const isToday = cell === pragueLogicalDateString();
          const selected = cell === selectedDay;
          const data = cellsData[cell] ?? emptyCell();

          return (
            <button
              key={cell}
              onClick={() => setSelectedDay((d) => (d === cell ? null : cell))}
              className={
                'h-24 xl:h-auto xl:min-h-[3rem] p-1 relative rounded-lg border text-left flex flex-col text-xs overflow-hidden transition-colors ' +
                (selected
                  ? 'border-aqua/60 bg-aqua/10'
                  : isToday
                  ? 'border-primary/40 bg-primary/5 hover:bg-muted'
                  : 'border-border bg-secondary/30 hover:bg-muted') +
                (outside && !selected ? ' opacity-45 hover:opacity-80' : '')
              }
            >
              {/* Den vpravo nahoře */}
              <span
                className={
                  'absolute top-1 right-1.5 text-sm leading-none tabular-nums ' +
                  (isToday ? 'font-bold text-primary' : 'text-muted-foreground')
                }
              >
                {day}
              </span>

              {/* Ráno mlžení vlevo nahoře (fixní slot 09:00, rosič 06:00) */}
              {data.rano !== 'none' && (
                <span
                  className={`absolute top-0.5 left-1 leading-none ${MIST_CLASS[data.rano]}`}
                  title={data.rano === 'auto' ? 'Ráno — rosič' : 'Ráno mlženo'}
                >
                  <Drop />
                </span>
              )}

              {/* Večer mlžení vpravo dole (fixní slot 22:00, rosič 22:00) */}
              {data.vecer !== 'none' && (
                <span
                  className={`absolute bottom-0.5 right-1 leading-none ${MIST_CLASS[data.vecer]}`}
                  title={data.vecer === 'auto' ? 'Večer — rosič' : 'Večer mlženo'}
                >
                  <Drop />
                </span>
              )}

              {/* Tři pásy pro náhodné mlžení a krmení podle hodiny */}
              <div className="flex-1 flex flex-col pt-4 pb-4">
                {(['top', 'mid', 'bot'] as Band[]).map((band, idx) => (
                  <BandRow
                    key={band}
                    align={idx === 0 ? 'start' : idx === 2 ? 'end' : 'center'}
                    nahodne={data.nahodneByBand[band]}
                    foodByGecko={data.foodByBand[band]}
                    geckos={geckos}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Drop className={MIST_CLASS.manual} /> ručně
        </span>
        <span className="inline-flex items-center gap-1">
          <Drop className={MIST_CLASS.auto} /> rosič
        </span>
      </p>

      {selectedDay && (
        <section className="mt-6 rounded-xl border border-aqua/25 bg-secondary/50 p-4">
          <h3 className="hub-title hub-num text-lg mb-3">{selectedDay}</h3>
          <DayDetail
            careEvents={careByDay[selectedDay] ?? []}
            mistingEvents={mistingByDay[selectedDay] ?? []}
            geckoById={geckoById}
          />
        </section>
      )}
    </div>
  );
}

function BandRow({
  align,
  nahodne,
  foodByGecko,
  geckos,
}: {
  align: 'start' | 'center' | 'end';
  nahodne: { auto: number; manual: number };
  foodByGecko: Record<number, Set<CareCategory>>;
  geckos: Gecko[];
}) {
  const justify =
    align === 'start' ? 'justify-start' : align === 'end' ? 'justify-end' : 'justify-center';
  const drops = ([['manual', nahodne.manual], ['auto', nahodne.auto]] as const).filter(
    ([, n]) => n > 0
  );
  return (
    <div
      className={
        'flex-1 flex flex-wrap gap-x-1 gap-y-0 items-center content-center text-[11px] leading-none ' +
        justify
      }
    >
      {drops.map(([kind, n]) => (
        <span
          key={kind}
          className={'inline-flex items-center ' + MIST_CLASS[kind]}
          title={kind === 'auto' ? `Rosič (${n}×)` : `Náhodné mlžení (${n}×)`}
        >
          <Drop />{n > 1 ? `×${n}` : ''}
        </span>
      ))}
      {geckos.map((g) => {
        const cats = foodByGecko[g.id];
        if (!cats || cats.size === 0) return null;
        return (
          <span key={g.id} className="inline-flex items-center gap-0.5">
            <span
              className="w-2 h-2 rounded-full border border-border/40 shrink-0"
              style={{ background: g.color_hex ?? '#ccc' }}
              aria-hidden
            />
            {CATEGORY_ORDER.filter((c) => cats.has(c)).map((c) => (
              <span key={c}>{CATEGORY_EMOJI[c]}</span>
            ))}
          </span>
        );
      })}
    </div>
  );
}

// Celé týdny od pondělí do neděle: měsíc plus dny sousedních měsíců,
// které se do jeho prvního a posledního týdne vejdou.
function buildMonthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const total = Math.ceil((lead + daysInMonth) / 7) * 7;
  const cells: string[] = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(Date.UTC(year, month - 1, 1 - lead + i));
    cells.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    );
  }
  return cells;
}

function DayDetail({
  careEvents,
  mistingEvents,
  geckoById,
}: {
  careEvents: CareEvent[];
  mistingEvents: MistingEvent[];
  geckoById: Record<number, Gecko>;
}) {
  if (careEvents.length === 0 && mistingEvents.length === 0) {
    return <p className="text-muted-foreground text-sm">Žádné události.</p>;
  }
  return (
    <div className="space-y-2 text-sm">
      {careEvents.map((ev) => {
        const gecko = geckoById[ev.gecko_id];
        return (
          <div key={`c-${ev.id}`} className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full border border-border/40 shrink-0"
              style={{ background: gecko?.color_hex ?? '#ccc' }}
              aria-hidden
            />
            <span className="font-medium">{gecko?.name}</span>
            <span className="text-muted-foreground">·</span>
            <span>
              {CATEGORY_EMOJI[ev.category]} {CATEGORY_LABELS[ev.category]}
            </span>
            <span className="hub-pill hub-pill-neutral tabular-nums">×{ev.count}</span>
            {ev.note && <span className="text-muted-foreground truncate">— {ev.note}</span>}
            <span className="text-muted-foreground ml-auto tabular-nums">{formatTime(ev.ts)}</span>
          </div>
        );
      })}
      {mistingEvents.map((ev) => {
        const byMister = ev.source === 'auto';
        const duration = formatDuration(ev.duration_sec);
        return (
          <div key={`m-${ev.id}`} className="flex items-center gap-2">
            <span
              className={
                'w-5 h-5 flex items-center justify-center ' +
                (byMister ? MIST_CLASS.auto : MIST_CLASS.manual)
              }
            >
              <Drop className="!w-4 !h-4" />
            </span>
            <span className="font-medium">Mlžení</span>
            <span className="text-muted-foreground">·</span>
            <span>{PART_OF_DAY_LABELS[ev.part_of_day]}</span>
            {byMister && (
              <span
                className="hub-pill hub-pill-neutral"
                title="zapsal automatický rosič"
              >
                <Bot className="w-3 h-3" />
                rosič
                {duration && <span className="tabular-nums">· {duration}</span>}
              </span>
            )}
            <span className="text-muted-foreground ml-auto tabular-nums">{formatTime(ev.ts)}</span>
          </div>
        );
      })}
    </div>
  );
}
