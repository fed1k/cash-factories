'use client';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/lib/api';
import { GameState, Summary } from '@/lib/types';
import { rub, signedRub } from '@/lib/format';
import { Notify } from './ui';

const C = { accent: '#2459e0', good: '#14894a', bad: '#c9352b', model: '#7046d6', muted: '#98a1b2', grid: '#eceef2' };
const axis = { fontSize: 12, fill: '#677084' };

export function ChartsTab({ game, rev, debug, notify }: { game: GameState; rev: number; debug: boolean; notify: Notify }) {
  const [data, setData] = useState<Summary | null>(null);
  useEffect(() => {
    api<Summary>('GET', `/games/${game.id}/reports/summary`)
      .then(setData)
      .catch((e) => notify(e.message, 'error'));
  }, [game.id, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="loading">Загрузка…</div>;
  if (data.days.length === 0) return <div className="card empty">Графики появятся после первого дня.</div>;

  const firstWeek = data.days.slice(0, 7).filter((d) => d.observedError !== null);
  const lastWeek = data.days.slice(-7).filter((d) => d.observedError !== null);
  const avg = (xs: typeof firstWeek, k: 'observedError' | 'trueError') => (xs.length ? xs.reduce((s, d) => s + (d[k] ?? 0), 0) / xs.length : null);
  const e1 = avg(firstWeek, 'observedError');
  const e2 = avg(lastWeek, 'observedError');

  return (
    <div className="stack">
      <div className="grid-2">
        <div className="card">
          <h3>Касса на конец дня</h3>
          <div className="card-sub" style={{ marginBottom: 8 }}>
            Сейчас {rub(data.cash)}
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={data.days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: C.grid }} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip formatter={(v) => rub(Number(v))} labelFormatter={(d) => `День ${d}`} />
              <Line type="linear" dataKey="cash" name="Касса" stroke={C.accent} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <h3>Чистая прибыль по дням</h3>
          <div className="card-sub" style={{ marginBottom: 8 }}>
            Выручка − себестоимость − списания − аренда − зарплата
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={data.days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: C.grid }} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={64} />
              <Tooltip formatter={(v) => signedRub(Number(v))} labelFormatter={(d) => `День ${d}`} />
              <ReferenceLine y={0} stroke={C.muted} />
              <Bar dataKey="netProfit" name="Прибыль" radius={[3, 3, 0, 0]}>
                {data.days.map((d) => (
                  <Cell key={d.day} fill={d.netProfit >= 0 ? C.good : C.bad} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="model">Точность прогноза: учится ли модель?</h3>
            <div className="card-sub">
              Средняя ошибка |прогноз − продажи| / продажи по дням без распродаж
              {debug && <> · пунктир — ошибка относительно истинного спроса (видна только в отладке)</>}.
              {e1 !== null && e2 !== null && data.days.length >= 14 && (
                <>
                  {' '}
                  Первая неделя: <b>{e1.toFixed(1)}%</b>, последняя: <b className={e2 < e1 ? 'good' : 'bad'}>{e2.toFixed(1)}%</b>.
                </>
              )}{' '}
              Нижняя граница ≈ 8–10%: спрос случаен (±15%), идеальный прогноз невозможен.
            </div>
          </div>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={data.days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: C.grid }} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={48} unit="%" />
            <Tooltip formatter={(v) => `${v}%`} labelFormatter={(d) => `День ${d}`} />
            <Legend />
            <Line type="linear" dataKey="observedError" name="Ошибка vs продажи" stroke={C.model} strokeWidth={2} dot={{ r: 2 }} connectNulls />
            {debug && <Line type="linear" dataKey="trueError" name="Ошибка vs истинный спрос" stroke={C.muted} strokeDasharray="5 4" dot={false} connectNulls />}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Изменений весов модели по дням</h3>
          <div className="card-sub" style={{ marginBottom: 8 }}>
            Много изменений в начале — модель «узнаёт» рынок; потом всё реже.
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={data.days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: C.grid }} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
              <Tooltip labelFormatter={(d) => `День ${d}`} />
              <Bar dataKey="paramChanges" name="Изменений" fill={C.model} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card">
          <h3>Распродажи и списания</h3>
          <div className="card-sub" style={{ marginBottom: 8 }}>
            Позиции, распроданные полностью (упущенный спрос), и стоимость списанной просрочки
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={data.days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: C.grid }} />
              <YAxis yAxisId="l" tick={axis} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
              <YAxis yAxisId="r" orientation="right" tick={axis} tickLine={false} axisLine={false} width={48} />
              <Tooltip labelFormatter={(d) => `День ${d}`} />
              <Legend />
              <Bar yAxisId="l" dataKey="stockouts" name="Распродано позиций" fill={C.bad} radius={[3, 3, 0, 0]} />
              <Bar yAxisId="r" dataKey="writeoff" name="Списано, ₽" fill="#d99a2b" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {data.perLocation.length > 1 && (
        <div className="card">
          <h3>Сводный отчёт по точкам</h3>
          <table className="data" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Точка</th>
                <th className="num">Открыта</th>
                <th className="num">Продано, шт</th>
                <th className="num">Выручка</th>
                <th className="num">Себестоимость</th>
                <th className="num">Списания</th>
                <th className="num">Аренда + ЗП</th>
                <th className="num">Прибыль</th>
                <th className="num">Распродаж</th>
              </tr>
            </thead>
            <tbody>
              {data.perLocation.map((l) => (
                <tr key={l.locationId}>
                  <td style={{ fontWeight: 600 }}>{l.name}</td>
                  <td className="num">день {l.openedOnDay}</td>
                  <td className="num">{l.soldUnits}</td>
                  <td className="num">{rub(l.revenue)}</td>
                  <td className="num">{rub(l.cogs)}</td>
                  <td className="num">{rub(l.writeoff)}</td>
                  <td className="num">{rub(l.fixed)}</td>
                  <td className={`num ${l.netProfit >= 0 ? 'good' : 'bad'}`}>{signedRub(l.netProfit)}</td>
                  <td className="num">{l.stockouts}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Итого по сети</td>
                <td />
                <td className="num">{data.perLocation.reduce((s, l) => s + l.soldUnits, 0)}</td>
                <td className="num">{rub(data.perLocation.reduce((s, l) => s + l.revenue, 0))}</td>
                <td className="num">{rub(data.perLocation.reduce((s, l) => s + l.cogs, 0))}</td>
                <td className="num">{rub(data.perLocation.reduce((s, l) => s + l.writeoff, 0))}</td>
                <td className="num">{rub(data.perLocation.reduce((s, l) => s + l.fixed, 0))}</td>
                <td className="num">{signedRub(data.perLocation.reduce((s, l) => s + l.netProfit, 0))}</td>
                <td className="num">{data.perLocation.reduce((s, l) => s + l.stockouts, 0)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
