'use client';
import { Factors } from '@/lib/types';
import { num, WEEKDAY_SHORT } from '@/lib/format';

/**
 * Hover tooltip that shows WHY the forecast is what it is:
 *   F = base × weekday × price × trend × footfall
 * Learned factors (weekday, trend) are highlighted in violet.
 */
export function ForecastTip({ value, factors, dow, children }: { value: number; factors: Factors; dow: number; children?: React.ReactNode }) {
  return (
    <span className="tip" tabIndex={0}>
      {children ?? num(value, 1)}
      <span className="tip-body">
        <b>Прогноз спроса = произведение факторов</b>
        <hr />
        <div className="f-row"><span>Базовый спрос (каталог)</span><span>{num(factors.base, 1)}</span></div>
        <div className="f-row f-learned"><span>× день недели «{WEEKDAY_SHORT[dow]}» (обучается)</span><span>{num(factors.weekday, 3)}</span></div>
        <div className="f-row"><span>× цена (эластичность)</span><span>{num(factors.price, 3)}</span></div>
        <div className="f-row f-learned"><span>× тренд (обучается)</span><span>{num(factors.trend, 3)}</span></div>
        <div className="f-row"><span>× посещаемость точки</span><span>{num(factors.footfall, 2)}</span></div>
        <hr />
        <div className="f-row"><b>= прогноз</b><b>{num(value, 2)} шт</b></div>
        <div style={{ marginTop: 6, opacity: 0.75 }}>Фиолетовые факторы модель подстраивает после каждого дня — см. вкладку «Адаптация».</div>
      </span>
    </span>
  );
}
