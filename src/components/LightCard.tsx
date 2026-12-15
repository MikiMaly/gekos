import { useCallback, useEffect, useState } from 'react';
import { Lightbulb, Moon, Sun, Sunrise, Sunset, ArrowRight } from 'lucide-react';
import { lightApi, type LightPlan, type LightResponse } from '../lib/api';
import { formatDateTime, formatTime } from '../lib/format';
import { pragueDateString } from '../lib/time';

// Karta „Světlo" na dashboardu: fáze světla gekonů podle časového plánu
// v aplikaci Sinkor, jak ji spočítá Home Assistant (sensor.svetlo_gekonu_faze)
// a pošle do hubu. Jen čtení — z hubu se světlo neovládá.
//
// Karta si data tahá sama a chyby drží u sebe: když HA mlčí nebo endpoint
// selže, ukáže to tady a zbytek dashboardu jede dál.

const REFRESH_MS = 60_000;

// Barvy kanálů jsou data (jako color_hex gekona), ne paleta hubu: R, G, B, W
// se kreslí barvou, kterou světlo skutečně svítí.
const CHANNELS: { key: 'r' | 'g' | 'b' | 'w'; label: string; color: string }[] = [
  { key: 'r', label: 'R', color: 'rgb(255 64 64)' },
  { key: 'g', label: 'G', color: 'rgb(64 220 96)' },
  { key: 'b', label: 'B', color: 'rgb(72 120 255)' },
  { key: 'w', label: 'W', color: 'rgb(255 250 235)' },
];

/** Přibližný odstín světla z plánu: bílý kanál přidá do všech tří. */
function swatchColor(p: LightPlan): string | null {
  if (p.r + p.g + p.b + p.w === 0) return null;
  const ch = (x: number) => Math.round(Math.min(100, x + p.w * 0.9) * 2.55);
  return `rgb(${ch(p.r)} ${ch(p.g)} ${ch(p.b)})`;
}

/** Ikona podle jasu a denní doby fáze (názvy fází se můžou v plánu změnit). */
function phaseIcon(p: LightPlan) {
  if (p.r + p.g + p.b + p.w === 0) return Moon;
  if (p.w >= 60) return Sun;
  // Slabé světlo: před polednem rozbřesk, po něm soumrak.
  return Number(p.faze_od.slice(0, 2)) < 12 ? Sunrise : Sunset;
}

function when(iso: string): string {
  return pragueDateString(new Date(iso)) === pragueDateString() ? formatTime(iso) : formatDateTime(iso);
}

export default function LightCard() {
  const [data, setData] = useState<LightResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await lightApi.get());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const status = data?.status;
  const plan = data?.plan ?? null;
  const problem = failed || status === 'stale' || status === 'unavailable';

  let pill: { cls: string; text: string } | null = null;
  if (failed) pill = { cls: 'hub-pill-danger', text: 'nejde načíst' };
  else if (status === 'stale') pill = { cls: 'hub-pill-warn', text: 'HA mlčí' };
  else if (status === 'unavailable') pill = { cls: 'hub-pill-warn', text: 'bez hodnoty' };
  else if (status === 'ok') pill = { cls: 'hub-pill-ok', text: 'živě' };

  const Icon = plan ? phaseIcon(plan) : Lightbulb;
  const swatch = plan ? swatchColor(plan) : null;

  return (
    <div className={'hub-card p-5 ' + (problem ? 'hub-edge-warn' : '')}>
      <header className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Icon className={'w-5 h-5 shrink-0 ' + (status === 'ok' ? 'text-mint' : 'text-muted-foreground')} />
          <h3 className="hub-title text-xl">Světlo</h3>
        </div>
        {pill && <span className={'hub-pill ' + pill.cls}>{pill.text}</span>}
      </header>

      {!data && !failed && <p className="text-sm text-muted-foreground">Načítám…</p>}

      {failed && !data && (
        <p className="text-sm text-raspberry">Fázi světla teď nejde načíst. Zkusím to znovu za minutu.</p>
      )}

      {status === 'never' && (
        <p className="text-sm text-muted-foreground">
          Home Assistant zatím žádnou fázi neposlal.
        </p>
      )}

      {status === 'unavailable' && !plan && (
        <p className="text-sm text-muted-foreground">
          Snímač fáze v Home Assistantu teď nemá hodnotu
          {data?.received_at ? ` (hlášení z ${when(data.received_at)})` : ''}.
        </p>
      )}

      {plan && (
        <div className={status === 'ok' ? '' : 'opacity-60'}>
          <div className="flex items-center gap-3 mb-3">
            <span
              className="w-9 h-9 rounded-full shrink-0 border border-border"
              style={
                swatch
                  ? { background: swatch, boxShadow: `0 0 14px 1px ${swatch}` }
                  : { background: 'var(--hub-ink-4)' }
              }
              title={swatch ? 'Přibližný odstín podle plánu' : 'Zhasnuto'}
              aria-hidden
            />
            <div className="min-w-0">
              <div className="font-medium leading-tight first-letter:uppercase">{plan.faze}</div>
              <div className="text-xs text-muted-foreground tabular-nums">od {plan.faze_od}</div>
            </div>
          </div>

          <div className="mb-3">
            <div className="flex items-center justify-between gap-2 text-xs mb-1">
              <span className="flex items-center gap-1 min-w-0 text-muted-foreground">
                <ArrowRight className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  <span className="text-foreground">{plan.dalsi_faze}</span> v{' '}
                  <span className="tabular-nums">{plan.dalsi_od}</span>
                </span>
              </span>
              <span className="tabular-nums text-muted-foreground">{plan.prubeh_prechodu_pct} %</span>
            </div>
            <div className="hub-meter" title="Průběh přechodu do další fáze">
              <span className="bg-mint" style={{ width: `${plan.prubeh_prechodu_pct}%` }} />
            </div>
          </div>

          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1.5">
            {CHANNELS.map((c) => (
              <div key={c.key} className="contents">
                <span className="hub-label">{c.label}</span>
                <div className="hub-meter">
                  <span style={{ width: `${plan[c.key]}%`, background: c.color }} />
                </div>
                <span className="text-xs tabular-nums text-muted-foreground w-10 text-right">
                  {plan[c.key]} %
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data && data.status !== 'never' && (
        <p className="text-[11px] leading-snug text-muted-foreground mt-3">
          {status === 'stale' && data.received_at ? (
            <span className="text-apricot">
              Home Assistant se neozval od {when(data.received_at)}.{' '}
            </span>
          ) : null}
          Plán z aplikace Sinkor, ne změřený stav světla
          {status !== 'stale' && data.received_at ? ` · ${when(data.received_at)}` : ''}.
        </p>
      )}
    </div>
  );
}
