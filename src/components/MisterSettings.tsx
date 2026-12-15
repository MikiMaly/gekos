import { useState } from 'react';
import { Bot, Settings2, Check, X } from 'lucide-react';
import { api, type MisterResponse } from '../lib/api';
import {
  formatCycleTimes,
  formatInterval,
  MISTER_INTERVALS,
  MISTER_MAX_DURATION_SEC,
} from '../../functions/_lib/mister';

// Řádek „Rosič jede každých … " v kartě Mlžení + úprava nastavení rosiče.
// Když se rosič překlikne na časovači, stačí to tady přepsat: cron pak
// zapisuje cykly do historie podle nového nastavení (od příštího cyklu).

interface Props {
  mister: MisterResponse;
  onChange: () => void;
}

export default function MisterSettings({ mister, onChange }: Props) {
  const { settings, cycles } = mister;
  const [editing, setEditing] = useState(false);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [interval, setIntervalMin] = useState(settings.interval_min);
  const [duration, setDuration] = useState(String(settings.duration_sec));
  const [start, setStart] = useState(settings.start_hhmm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setEnabled(settings.enabled);
    setIntervalMin(settings.interval_min);
    setDuration(String(settings.duration_sec));
    setStart(settings.start_hhmm);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.mister.save({
        enabled,
        interval_min: interval,
        duration_sec: Number(duration),
        start_hhmm: start,
      });
      setEditing(false);
      onChange();
    } catch (e) {
      // Server vrací {"error": "…"} česky; z "400 Bad Request: {...}" vytáhnu text.
      const msg = e instanceof Error ? e.message : String(e);
      const m = msg.match(/"error"\s*:\s*"([^"]+)"/);
      setError(m ? m[1] : 'Uložení se nepovedlo.');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground mb-3">
        <Bot className="w-3.5 h-3.5 shrink-0" />
        <p className="flex-1">
          {settings.enabled ? (
            <>
              Rosič jede každých {formatInterval(settings.interval_min)} po {settings.duration_sec} s (
              {formatCycleTimes(cycles)}). Ruční kapku navíc zapiš jako náhodnou.
            </>
          ) : (
            <>Rosič je vypnutý — mlžení zapisuj ručně, ráno a večer se zase připomíná.</>
          )}
        </p>
        <button
          onClick={open}
          className="hub-btn hub-btn-ghost hub-btn-icon !min-h-7 !w-7 -mt-1 shrink-0"
          aria-label="Upravit nastavení rosiče"
          title="Upravit nastavení rosiče"
        >
          <Settings2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // Náhled časů podle rozepsaného formuláře, ať je hned vidět, co z toho vyjde.
  const preview = /^\d{2}:\d{2}$/.test(start)
    ? (() => {
        const [h, m] = start.split(':').map(Number);
        const s0 = h * 60 + m;
        const times: string[] = [];
        for (let t = s0 % interval; t < 1440; t += interval) {
          times.push(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
        }
        return times.length <= 8 ? times.join(' · ') : `${times.length}× denně`;
      })()
    : '';

  return (
    <div className="rounded-lg border border-border p-3 mb-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="hub-label flex items-center gap-1.5">
          <Bot className="w-3.5 h-3.5" /> Rosič
        </span>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-[var(--hub-aqua)] w-4 h-4"
          />
          běží
        </label>
      </div>

      <div className={'grid grid-cols-2 gap-2 ' + (enabled ? '' : 'opacity-50')}>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Jak často (každých)
          <select
            className="hub-input !py-1.5 text-sm"
            value={interval}
            onChange={(e) => setIntervalMin(Number(e.target.value))}
            disabled={!enabled}
          >
            {MISTER_INTERVALS.map((m) => (
              <option key={m} value={m}>
                {formatInterval(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Délka cyklu (s)
          <input
            type="number"
            min={1}
            max={MISTER_MAX_DURATION_SEC}
            className="hub-input !py-1.5 text-sm tabular-nums"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            disabled={!enabled}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground col-span-2">
          Jeden z cyklů začíná v
          <input
            type="time"
            className="hub-input !py-1.5 text-sm tabular-nums"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            disabled={!enabled}
          />
        </label>
      </div>

      {enabled && preview && (
        <p className="text-[11px] text-muted-foreground">
          Cykly: {preview}
        </p>
      )}

      {error && <p className="text-xs text-raspberry">{error}</p>}

      <div className="flex justify-end gap-2">
        <button onClick={() => setEditing(false)} className="hub-btn hub-btn-sm hub-btn-ghost" disabled={saving}>
          <X className="w-3.5 h-3.5" /> Zrušit
        </button>
        <button onClick={save} className="hub-btn hub-btn-sm hub-btn-aqua" disabled={saving}>
          <Check className="w-3.5 h-3.5" /> Uložit
        </button>
      </div>
    </div>
  );
}
