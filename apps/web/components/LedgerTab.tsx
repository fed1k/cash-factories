'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { GameState, LedgerEntry } from '@/lib/types';
import { LEDGER_LABEL, rub, signedRub } from '@/lib/format';
import { Notify } from './ui';

export function LedgerTab({ game, rev, notify }: { game: GameState; rev: number; notify: Notify }) {
  const [type, setType] = useState('');
  const [day, setDay] = useState('');
  const [locationId, setLocationId] = useState('');
  const [data, setData] = useState<{ entries: LedgerEntry[]; totals: Record<string, number> } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams();
    if (type) q.set('type', type);
    if (day) q.set('day', day);
    if (locationId) q.set('locationId', locationId);
    api<{ entries: LedgerEntry[]; totals: Record<string, number> }>('GET', `/games/${game.id}/ledger?${q}`)
      .then(setData)
      .catch((e) => notify(e.message, 'error'));
  }, [game.id, rev, type, day, locationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const locName = (id: string | null) => game.locations.find((l) => l.id === id)?.name ?? '—';
  const cashFlow = data ? data.entries.reduce((s, e) => s + e.amount, 0) : 0;

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Бухгалтерский журнал</h2>
            <div className="card-sub">
              Каждое движение денег — отдельная проводка. Касса = 3 000 ₽ стартового капитала + сумма всех проводок. Списание просрочки не двигает деньги (товар уже оплачен),
              но показывает убыток по себестоимости.
            </div>
          </div>
        </div>
        <div className="row">
          <select className="input" style={{ width: 180 }} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Все типы</option>
            {Object.entries(LEDGER_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input className="input" style={{ width: 120 }} type="number" min={1} placeholder="День" value={day} onChange={(e) => setDay(e.target.value)} />
          {game.locations.length > 1 && (
            <select className="input" style={{ width: 200 }} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Все точки</option>
              {game.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
          {(type || day || locationId) && (
            <button className="btn" onClick={() => { setType(''); setDay(''); setLocationId(''); }}>
              Сбросить фильтры
            </button>
          )}
        </div>
        {data && (
          <div className="row" style={{ marginTop: 12, gap: 6 }}>
            {Object.entries(data.totals).map(([k, v]) => (
              <span key={k} className={`chip ${v > 0 ? 'chip-good' : v < 0 ? (k === 'WRITEOFF' ? 'chip-warn' : 'chip-bad') : ''}`}>
                {LEDGER_LABEL[k]}: {signedRub(v)}
              </span>
            ))}
            <span className="chip chip-accent">Денежный поток по выборке: {signedRub(cashFlow)}</span>
          </div>
        )}
      </div>

      <div className="card">
        {!data || data.entries.length === 0 ? (
          <div className="empty">Проводок нет.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th className="num">День</th>
                  <th>Тип</th>
                  {game.locations.length > 1 && <th>Точка</th>}
                  <th>Описание</th>
                  <th className="num">Кол-во</th>
                  <th className="num">Деньги</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="num">{e.day}</td>
                    <td>
                      <span className="chip">{LEDGER_LABEL[e.type]}</span>
                    </td>
                    {game.locations.length > 1 && <td className="small">{locName(e.locationId)}</td>}
                    <td>{e.memo}</td>
                    <td className="num">{e.qty ?? ''}</td>
                    <td className={`num ${e.amount > 0 ? 'good' : e.amount < 0 ? 'bad' : 'warn'}`}>
                      {e.type === 'WRITEOFF' ? `0 ₽ (убыток ${rub(e.costValue ?? 0)})` : signedRub(e.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
