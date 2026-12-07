'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { DayReport, GameState } from '@/lib/types';
import { LEDGER_LABEL, num, rub, signedRub } from '@/lib/format';
import { ForecastTip } from './ForecastTip';
import { Kpi } from './ui';

interface Props {
  game: GameState;
  lastReport: DayReport | null;
  debug: boolean;
  onOpenAdaptation: () => void;
}

export function ReportTab({ game, lastReport, debug, onOpenAdaptation }: Props) {
  const [day, setDay] = useState<number>(lastReport?.day ?? game.daysPlayed);
  const [report, setReport] = useState<DayReport | null>(lastReport);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (lastReport) {
      setDay(lastReport.day);
      setReport(lastReport);
    }
  }, [lastReport]);

  useEffect(() => {
    if (day < 1) return;
    if (report?.day === day) return;
    api<DayReport>('GET', `/games/${game.id}/days/${day}`)
      .then((r) => {
        setReport(r);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [day, game.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (game.daysPlayed === 0) {
    return <div className="card empty">Ещё ни одного дня не сыграно. Закупитесь на вкладке «Магазин» и откройте первый день.</div>;
  }

  return (
    <div className="stack">
      <div className="row">
        <button className="btn" disabled={day <= 1} onClick={() => setDay(day - 1)}>
          ← День {day - 1}
        </button>
        <select className="input" style={{ width: 160 }} value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {Array.from({ length: game.daysPlayed }, (_, i) => game.daysPlayed - i).map((d) => (
            <option key={d} value={d}>
              День {d}
            </option>
          ))}
        </select>
        <button className="btn" disabled={day >= game.daysPlayed} onClick={() => setDay(day + 1)}>
          День {day + 1} →
        </button>
      </div>
      {error && <div className="banner banner-bad">{error}</div>}
      {report && report.day === day && <ReportView report={report} debug={debug} onOpenAdaptation={onOpenAdaptation} isLatest={lastReport?.day === day} />}
    </div>
  );
}

function ReportView({ report, debug, onOpenAdaptation, isLatest }: { report: DayReport; debug: boolean; onOpenAdaptation: () => void; isLatest: boolean }) {
  const t = report.totals;
  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>
              Итоги дня {report.day} — {report.weekdayName}
            </h2>
            <div className="card-sub">
              Касса: {rub(report.cashStart)} → <b>{rub(report.cashEnd)}</b> ({signedRub(report.cashDelta)} за день, включая закупки)
            </div>
          </div>
          <div className="row">
            {debug && report.heatwave && <span className="chip chip-warn">☀ жара (скрытое событие рынка)</span>}
            {t.stockouts > 0 && <span className="chip chip-bad">распродано: {t.stockouts} поз.</span>}
            {t.expiredUnits > 0 && <span className="chip chip-warn">списано: {t.expiredUnits} шт.</span>}
          </div>
        </div>

        <div className="grid-4">
          <Kpi label="Выручка" value={rub(t.revenue)} hint={`продано ${t.soldUnits} шт.`} tone="good" />
          <Kpi label="Себестоимость проданного" value={rub(t.cogs)} hint={`валовая прибыль ${rub(t.revenue - t.cogs)}`} />
          <Kpi label="Аренда + зарплата + списания" value={rub(t.fixedCosts + t.writeoffCost)} hint={t.writeoffCost ? `из них списания ${rub(t.writeoffCost)}` : 'списаний нет'} />
          <Kpi
            label="Чистая прибыль дня"
            value={signedRub(t.netProfit)}
            tone={t.netProfit >= 0 ? 'good' : 'bad'}
            hint="выручка − себестоимость − списания − аренда − зарплата"
          />
        </div>

        {report.notices && report.notices.length > 0 && isLatest && (
          <div className="stack" style={{ gap: 6, marginTop: 12 }}>
            {report.notices.map((n, i) => (
              <div key={i} className={`banner ${n.includes('банкрот') ? 'banner-bad' : n.includes('Модель') ? 'banner-model' : 'banner-info'}`}>
                {n}
              </div>
            ))}
          </div>
        )}
      </div>

      {report.locations.map((l) => (
        <div className="card" key={l.locationId}>
          <div className="card-head">
            <div>
              <h3>{l.name}: прогноз против факта</h3>
              <div className="card-sub">
                «Ошибка» = (продано − прогноз) / прогноз. При распродаже реальный спрос был выше продаж — модель это учитывает.
              </div>
            </div>
            <span className={`chip ${l.netProfit >= 0 ? 'chip-good' : 'chip-bad'}`}>прибыль {signedRub(l.netProfit)}</span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Товар</th>
                  <th className="num">Цена</th>
                  <th className="num">Прогноз</th>
                  <th className="num">Было на полке</th>
                  <th className="num">Продано</th>
                  {debug && <th className="num">Истинный спрос</th>}
                  <th className="num">Ошибка</th>
                  <th>Итог</th>
                  <th className="num">Выручка</th>
                </tr>
              </thead>
              <tbody>
                {l.records.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.productName}</td>
                    <td className="num">{r.price} ₽</td>
                    <td className="num">
                      <ForecastTip value={r.forecast} factors={r.forecastBreakdown} dow={report.dow} />
                    </td>
                    <td className="num">{r.available}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{r.sold}</td>
                    {debug && <td className="num muted">{r.trueDemand}</td>}
                    <td className={`num ${r.error === null ? '' : Math.abs(r.error) <= 5 ? 'good' : Math.abs(r.error) > 25 ? 'bad' : ''}`}>
                      {r.available === 0 ? '—' : r.error === null ? '—' : `${r.error > 0 ? '+' : ''}${r.error}%`}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {r.available === 0 && <span className="chip">не было товара</span>}
                        {r.stockout && <span className="chip chip-bad">всё распродано</span>}
                        {r.expired > 0 && <span className="chip chip-warn">списано {r.expired}</span>}
                        {!r.stockout && r.available > 0 && r.expired === 0 && <span className="chip">остаток {r.available - r.sold}</span>}
                      </div>
                    </td>
                    <td className="num">{rub(r.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <div className="card">
        <div className="card-head">
          <div>
            <h3 className="model">Чему модель научилась за этот день</h3>
            <div className="card-sub">Каждое изменение весов прогноза с причиной. Сводка по всем дням — на вкладке «Адаптация».</div>
          </div>
          <button className="btn btn-model" onClick={onOpenAdaptation}>
            Почему изменилось? →
          </button>
        </div>
        {report.adaptationEvents.length === 0 ? (
          <div className="muted">Прогнозы оказались достаточно точными (ошибка в пределах «мёртвой зоны») — модель ничего не меняла.</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {report.adaptationEvents.map((e) => (
              <li key={e.id} style={{ marginBottom: 4 }}>
                {e.message}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <details>
          <summary>Проводки дня ({report.ledger.length})</summary>
          <table className="data" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Тип</th>
                <th>Описание</th>
                <th className="num">Деньги</th>
              </tr>
            </thead>
            <tbody>
              {report.ledger.map((e) => (
                <tr key={e.id}>
                  <td>
                    <span className="chip">{LEDGER_LABEL[e.type]}</span>
                  </td>
                  <td>{e.memo}</td>
                  <td className={`num ${e.amount > 0 ? 'good' : e.amount < 0 ? 'bad' : 'muted'}`}>
                    {e.type === 'WRITEOFF' ? `убыток ${rub(e.costValue ?? 0)}` : signedRub(e.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
      {debug && (
        <div className="small muted">
          Режим отладки: «Истинный спрос» — сколько покупателей реально пришло (скрытая модель рынка). Модель адаптации его не видит — она учится только по продажам, остаткам и списаниям.
        </div>
      )}
    </>
  );
}
