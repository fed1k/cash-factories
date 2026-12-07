'use client';
import { useEffect, useMemo, useState } from 'react';
import { GameState, Item, LocationState } from '@/lib/types';
import { num, priceFactor, rub } from '@/lib/format';
import { ForecastTip } from './ForecastTip';

type Draft = Record<string, string>; // `${locationId}:${productId}` → input text

interface Props {
  game: GameState;
  busy: boolean;
  onBuy: (locationId: string, items: Array<{ productId: string; qty: number }>) => Promise<void>;
  onSavePrices: (locationId: string, prices: Array<{ productId: string; price: number }>) => Promise<void>;
  onRunDay: () => Promise<void>;
}

const k = (l: string, p: string) => `${l}:${p}`;
const toInt = (s: string | undefined) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

export function ShopTab({ game, busy, onBuy, onSavePrices, onRunDay }: Props) {
  const [locId, setLocId] = useState(game.locations[0].id);
  const [qty, setQty] = useState<Draft>({});
  const [prices, setPrices] = useState<Draft>({});

  // A new day (or new game) starts with empty drafts.
  useEffect(() => {
    setQty({});
    setPrices({});
  }, [game.day, game.id]);
  useEffect(() => {
    if (!game.locations.some((l) => l.id === locId)) setLocId(game.locations[0].id);
  }, [game.locations, locId]);

  const loc = game.locations.find((l) => l.id === locId) ?? game.locations[0];

  // Pending changes across ALL locations
  const pending = useMemo(() => {
    let cost = 0;
    let lines = 0;
    let priceEdits = 0;
    for (const l of game.locations)
      for (const it of l.items) {
        const q = toInt(qty[k(l.id, it.productId)]);
        if (q > 0) {
          cost += q * it.unitCost;
          lines++;
        }
        const p = prices[k(l.id, it.productId)];
        if (p !== undefined && toInt(p) > 0 && toInt(p) !== it.price) priceEdits++;
      }
    return { cost, lines, priceEdits };
  }, [qty, prices, game.locations]);

  const overBudget = pending.cost > game.cash;

  async function applyPending() {
    for (const l of game.locations) {
      const priceList = l.items
        .map((it) => ({ productId: it.productId, price: toInt(prices[k(l.id, it.productId)]) }))
        .filter((p, i) => p.price > 0 && p.price !== l.items[i].price);
      if (priceList.length) await onSavePrices(l.id, priceList);
      const items = l.items.map((it) => ({ productId: it.productId, qty: toInt(qty[k(l.id, it.productId)]) })).filter((i) => i.qty > 0);
      if (items.length) await onBuy(l.id, items);
    }
    setQty({});
    setPrices({});
  }

  async function runDay() {
    await applyPending();
    await onRunDay();
  }

  const fillSuggested = (l: LocationState) =>
    setQty((d) => ({ ...d, ...Object.fromEntries(l.items.map((it) => [k(l.id, it.productId), it.suggestedQty ? String(it.suggestedQty) : ''])) }));

  const runLabel =
    pending.lines || pending.priceEdits
      ? `${pending.priceEdits ? 'Сохранить цены, ' : ''}${pending.lines ? `закупить на ${rub(pending.cost)} и ` : ''}открыть день ${game.day}`
      : `Открыть магазин: день ${game.day}`;

  const totalStock = game.locations.flatMap((l) => l.items).reduce((s, i) => s + i.onHand, 0);

  return (
    <div className="stack">
      {game.locations.length > 1 && (
        <div className="row">
          {game.locations.map((l) => (
            <button key={l.id} className={`btn ${l.id === loc.id ? 'btn-primary' : ''}`} onClick={() => setLocId(l.id)}>
              {l.name} <span className="small" style={{ opacity: 0.8 }}>×{l.footfall} посещ.</span>
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <div>
            <h2>
              {loc.name} — утро дня {game.day}, {game.weekdayName}
            </h2>
            <div className="card-sub">
              Закупите товар и проверьте цены. Прогноз — сколько модель ожидает продать сегодня; наведите на него, чтобы увидеть, из чего он сложен.
            </div>
          </div>
          <div className="row">
            <button className="btn" onClick={() => fillSuggested(loc)} disabled={busy}>
              ↓ Заполнить по рекомендации
            </button>
            {(pending.lines > 0 || pending.priceEdits > 0) && (
              <button className="btn" onClick={() => { setQty({}); setPrices({}); }} disabled={busy}>
                Очистить
              </button>
            )}
          </div>
        </div>

        {game.autoReorder && (
          <div className="banner banner-info" style={{ marginBottom: 12 }}>
            <span>🤖</span>
            <span>
              <b>Автозаказ включён.</b> Перед открытием система сама докупит каждый товар до уровня «рекомендация» = ⌈прогноз × страховой запас⌉. Можно докупить и вручную.
            </span>
          </div>
        )}
        {game.autoPricing && (
          <div className="banner banner-info" style={{ marginBottom: 12 }}>
            <span>🏷️</span>
            <span>
              <b>Автоцены включены.</b> Цена = себестоимость × наценка; наценку модель меняет по распродажам и списаниям.
            </span>
          </div>
        )}

        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Товар</th>
                <th className="num">Остаток</th>
                <th className="num">Цена, ₽</th>
                <th className="num">Прогноз продаж</th>
                <th className="num">Рекомендация</th>
                <th className="num">Закупить</th>
                <th className="num">Сумма</th>
              </tr>
            </thead>
            <tbody>
              {loc.items.map((it) => (
                <ProductRow
                  key={it.productId}
                  it={it}
                  dow={game.dow}
                  day={game.day}
                  autoPricing={game.autoPricing}
                  qty={qty[k(loc.id, it.productId)] ?? ''}
                  price={prices[k(loc.id, it.productId)]}
                  onQty={(v) => setQty((d) => ({ ...d, [k(loc.id, it.productId)]: v }))}
                  onPrice={(v) => setPrices((d) => ({ ...d, [k(loc.id, it.productId)]: v }))}
                />
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>
                  {game.locations.length > 1 ? 'Закупка по всем точкам' : 'Итого закупка'}
                  {overBudget && <span className="chip chip-bad" style={{ marginLeft: 8 }}>не хватает {rub(pending.cost - game.cash)}</span>}
                </td>
                <td className="num">{pending.lines ? `${pending.lines} поз.` : ''}</td>
                <td className={`num ${overBudget ? 'bad' : ''}`}>{rub(pending.cost)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontWeight: 650 }}>Что произойдёт при открытии дня</div>
            <div className="small muted" style={{ maxWidth: 680, marginTop: 4 }}>
              {pending.lines > 0 && <>1) закупка на {rub(pending.cost)} → </>}
              {game.autoReorder && <>автозаказ → </>}
              продажи по спросу покупателей → списание просроченного → аренда и зарплата ({rub(game.fixedCostsPerDay)}) → модель сравнит прогноз с продажами и подстроит веса.
              {totalStock === 0 && pending.lines === 0 && !game.autoReorder && (
                <b className="bad"> Полки пусты — без закупки выручки не будет, а аренду платить придётся.</b>
              )}
            </div>
          </div>
          <button className="btn btn-primary btn-big" onClick={runDay} disabled={busy || overBudget || game.status !== 'ACTIVE'}>
            ▶ {runLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProductRow(props: {
  it: Item;
  dow: number;
  day: number;
  autoPricing: boolean;
  qty: string;
  price: string | undefined;
  onQty: (v: string) => void;
  onPrice: (v: string) => void;
}) {
  const { it, dow, day, qty, price, autoPricing } = props;
  const q = toInt(qty);
  const newPrice = price !== undefined ? toInt(price) : it.price;
  const priceChanged = newPrice > 0 && newPrice !== it.price;
  // Preview: same formula as the server, only the price factor changes.
  const previewForecast = priceChanged ? (it.forecast / it.factors.price) * priceFactor(newPrice, it.refPrice, it.elasticity) : null;
  const margin = newPrice > 0 ? Math.round(((newPrice - it.unitCost) / newPrice) * 100) : 0;
  const coverage = it.forecast > 0 ? (it.onHand + q) / it.forecast : null;

  return (
    <tr>
      <td>
        <div style={{ fontWeight: 600 }}>{it.name}</div>
        <div className="small muted">
          закупка {it.unitCost} ₽ · годен {it.shelfLifeDays >= 60 ? `${it.shelfLifeDays} дн.` : <b className="warn">{it.shelfLifeDays} дн.</b>}
        </div>
      </td>
      <td className="num">
        <div style={{ fontWeight: 600 }}>{it.onHand}</div>
        {it.expiringToday > 0 && <div className="chip chip-warn" title="Если не продать сегодня — спишется вечером">{it.expiringToday} сгорит сегодня</div>}
        {it.expiringToday === 0 && it.batches.length > 0 && it.shelfLifeDays < 60 && (
          <div className="small faint">годен до дня {it.batches[0].expiresOnDay}</div>
        )}
      </td>
      <td className="num">
        <input
          className={`input input-num ${priceChanged ? 'changed' : ''}`}
          type="number"
          min={1}
          value={price ?? String(it.price)}
          disabled={autoPricing}
          onChange={(e) => props.onPrice(e.target.value)}
          aria-label={`Цена ${it.name}`}
        />
        <div className={`small ${margin < 20 ? 'warn' : 'faint'}`}>маржа {margin}%</div>
      </td>
      <td className="num">
        <ForecastTip value={it.forecast} factors={it.factors} dow={dow}>
          <b>{num(it.forecast, 1)}</b>
        </ForecastTip>
        {previewForecast !== null && (
          <div className="small" style={{ color: 'var(--accent)' }}>
            при {newPrice} ₽ → {num(previewForecast, 1)}
          </div>
        )}
      </td>
      <td className="num">
        <span className="tip" tabIndex={0}>
          {it.suggestedQty}
          <span className="tip-body">
            Рекомендация = ⌈прогноз × страховой запас⌉ − остаток
            <br />= ⌈{num(it.forecast, 1)} × {num(it.safety, 2)}⌉ − {it.onHand} = <b>{it.suggestedQty}</b>
            <hr />
            Страховой запас растёт после распродаж и снижается после списаний (обучается).
          </span>
        </span>
        <div>
          <button className="btn-link small" onClick={() => props.onQty(it.suggestedQty ? String(it.suggestedQty) : '')} disabled={it.suggestedQty === 0}>
            взять
          </button>
        </div>
      </td>
      <td className="num">
        <input
          className={`input input-num ${q > 0 ? 'changed' : ''}`}
          type="number"
          min={0}
          placeholder="0"
          value={qty}
          onChange={(e) => props.onQty(e.target.value)}
          aria-label={`Закупить ${it.name}`}
        />
        {coverage !== null && q > 0 && (
          <div className={`small ${coverage < 0.9 ? 'warn' : coverage > 2 && it.shelfLifeDays <= 4 ? 'warn' : 'faint'}`}>
            {coverage < 0.9 ? 'меньше прогноза' : coverage > 2 && it.shelfLifeDays <= 4 ? 'риск списания' : `хватит на ${num(coverage, 1)} дн.`}
          </div>
        )}
      </td>
      <td className="num">{q > 0 ? rub(q * it.unitCost) : <span className="faint">—</span>}</td>
    </tr>
  );
}
