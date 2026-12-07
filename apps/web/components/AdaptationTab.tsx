'use client';
import { Fragment, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { AdaptationEvent, ConfigResponse, Explanation, GameState, ParamCell, ParamRow, Rules } from '@/lib/types';
import { num, paramLabel, WEEKDAY_SHORT } from '@/lib/format';
import { Modal, Notify } from './ui';

interface Props {
  game: GameState;
  debug: boolean;
  rev: number;
  notify: Notify;
  onChanged: () => void;
}

const SOURCE_CHIP: Record<string, [string, string]> = {
  SALES: ['chip-model', 'продажи'],
  USER: ['chip-accent', 'вручную'],
  RESET: ['chip-bad', 'сброс'],
  TRANSFER: ['chip-good', 'перенос'],
};

export function AdaptationTab({ game, debug, rev, notify, onChanged }: Props) {
  const [explanations, setExplanations] = useState<Explanation[]>([]);
  const [rows, setRows] = useState<ParamRow[]>([]);
  const [events, setEvents] = useState<AdaptationEvent[]>([]);
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [locId, setLocId] = useState(game.locations[0].id);
  const [editing, setEditing] = useState<{ row: ParamRow; key: string; cell: ParamCell } | null>(null);
  const [confirmReset, setConfirmReset] = useState<{ productId?: string; name?: string } | null>(null);

  useEffect(() => {
    const id = game.id;
    Promise.all([
      api<Explanation[]>('GET', `/games/${id}/adaptation/explanations`),
      api<ParamRow[]>('GET', `/games/${id}/adaptation/params`),
      api<AdaptationEvent[]>('GET', `/games/${id}/adaptation/events?limit=150`),
      api<ConfigResponse>('GET', `/games/${id}/adaptation/config`),
    ])
      .then(([e, p, ev, c]) => {
        setExplanations(e);
        setRows(p);
        setEvents(ev);
        setConfig(c);
      })
      .catch((err) => notify(err.message, 'error'));
  }, [game.id, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reset(productId?: string) {
    try {
      const res = await api<{ paramsReset: number; rulesReset: boolean }>('POST', `/games/${game.id}/adaptation/reset`, productId ? { productId } : {});
      notify(`Сброшено параметров: ${res.paramsReset}${res.rulesReset ? '; правила — по умолчанию' : ''}`, 'model');
      onChanged();
    } catch (e: any) {
      notify(e.message, 'error');
    }
  }

  const visibleRows = rows.filter((r) => r.locationId === locId);
  const locExpl = explanations.filter((e) => game.locations.length === 1 || e.locationId === locId);

  return (
    <div className="stack">
      <div className="banner banner-model">
        <span style={{ fontSize: 18 }}>🧠</span>
        <div>
          <b>Как модель учится.</b> Прогноз = базовый спрос × <span className="model">фактор дня недели</span> × ценовой фактор × <span className="model">тренд</span> × посещаемость.
          После каждого дня для каждого товара считается ошибка <code>r = (спрос − прогноз) / прогноз</code>, ограниченная ±{config ? Math.round(config.rules.errorClamp * 100) : 50}%.
          Если |r| больше «мёртвой зоны» ({config ? Math.round(config.rules.deadBand * 100) : 5}%), веса сдвигаются: <code>тренд += {config?.rules.lrTrend ?? 0.1}·r</code>,{' '}
          <code>фактор дня += {config?.rules.lrWeekday ?? 0.25}·r</code>. Если товар распродан, спрос оценивается как продажи × {config?.rules.stockoutUplift ?? 1.15} и прогноз не снижается.
          Распродажа повышает страховой запас, списание просрочки — снижает.
        </div>
      </div>

      {game.locations.length > 1 && (
        <div className="row">
          {game.locations.map((l) => (
            <button key={l.id} className={`btn ${l.id === locId ? 'btn-primary' : ''}`} onClick={() => setLocId(l.id)}>
              {l.name}
            </button>
          ))}
        </div>
      )}

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head">
            <div>
              <h2>Почему изменилось?</h2>
              <div className="card-sub">Итоговое изменение каждого веса с момента последнего сброса и данные, которые его вызвали.</div>
            </div>
          </div>
          {locExpl.length === 0 ? (
            <div className="empty">Пока нечего объяснять: модель ещё не меняла веса. Сыграйте несколько дней.</div>
          ) : (
            <div style={{ maxHeight: 640, overflowY: 'auto', paddingRight: 4 }}>
              {locExpl.map((e) => (
                <div className="explain" key={`${e.locationId}${e.productId}${e.key}`}>
                  <div className="explain-title">
                    {e.title}
                    <span className={`chip ${e.changePct >= 0 ? 'chip-good' : 'chip-bad'}`}>
                      {num(e.from)} → {num(e.to)} ({e.changePct > 0 ? '+' : ''}
                      {e.changePct}%)
                    </span>
                  </div>
                  <div className="small" style={{ marginTop: 4 }}>
                    {e.summary}
                  </div>
                  {e.evidence.length > 0 && (
                    <div className="evidence">
                      {e.evidence.map((ev) => (
                        <span key={ev.day}>
                          день {ev.day}: прогноз {num(ev.forecast, 1)}, продано {ev.sold}/{ev.available}
                          {ev.stockout ? ' (всё)' : ''}
                          {ev.expired ? `, списано ${ev.expired}` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Текущие веса модели</h2>
                <div className="card-sub">
                  Цвет — насколько вес ушёл от начального значения. Нажмите на ячейку, чтобы изменить вручную.
                  {debug && ' Серым — скрытая «правда» рынка для дня недели.'}
                </div>
              </div>
              <button className="btn btn-danger" onClick={() => setConfirmReset({})}>
                ⟲ Сбросить всю адаптацию
              </button>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th className="num">Тренд</th>
                    {WEEKDAY_SHORT.map((d) => (
                      <th key={d} className="num">
                        {d}
                      </th>
                    ))}
                    <th className="num" title="Множитель к прогнозу при расчёте рекомендации закупки">Запас</th>
                    {game.stage === 'CHAIN' && <th className="num">Наценка</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((r) => (
                    <Fragment key={r.productId}>
                    <tr>
                      <td style={{ fontWeight: 600 }} title={debug ? r.truth?.story : undefined}>
                        {r.productName}
                      </td>
                      <td className="num">
                        <Heat cell={r.params.TREND} onClick={() => setEditing({ row: r, key: 'TREND', cell: r.params.TREND })} />
                      </td>
                      {WEEKDAY_SHORT.map((_, d) => {
                        const key = `WEEKDAY_${d}`;
                        return (
                          <td key={key} className="num" style={{ padding: '6px 3px' }}>
                            <Heat cell={r.params[key]} truth={debug ? r.truth?.weekday[d] : undefined} onClick={() => setEditing({ row: r, key, cell: r.params[key] })} />
                          </td>
                        );
                      })}
                      <td className="num">
                        <Heat cell={r.params.SAFETY} onClick={() => setEditing({ row: r, key: 'SAFETY', cell: r.params.SAFETY })} />
                      </td>
                      {game.stage === 'CHAIN' && (
                        <td className="num">
                          <Heat cell={r.params.MARKUP} onClick={() => setEditing({ row: r, key: 'MARKUP', cell: r.params.MARKUP })} />
                        </td>
                      )}
                      <td>
                        <button className="btn btn-sm" title="Сбросить веса этого товара" onClick={() => setConfirmReset({ productId: r.productId, name: r.productName })}>
                          ⟲
                        </button>
                      </td>
                    </tr>
                    {debug && r.truth && (
                      <tr>
                        <td colSpan={12} className="small faint" style={{ paddingTop: 0 }}>
                          Скрытая правда рынка: {r.truth.story}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {config && <RulesCard config={config} gameId={game.id} notify={notify} onChanged={onChanged} />}
        </div>
      </div>

      <div className="card">
        <details>
          <summary>Журнал изменений модели (последние {events.length})</summary>
          <table className="data" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>День</th>
                <th>Источник</th>
                <th>Что</th>
                <th className="num">Было → стало</th>
                <th>Почему</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="num">{e.day}</td>
                  <td>
                    <span className={`chip ${SOURCE_CHIP[e.source][0]}`}>{SOURCE_CHIP[e.source][1]}</span>
                  </td>
                  <td className="nowrap">{paramLabel(e.key)}</td>
                  <td className="num">{e.oldValue !== null && e.newValue !== null ? `${num(e.oldValue, 3)} → ${num(e.newValue, 3)}` : '—'}</td>
                  <td className="small">{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      {editing && (
        <EditParamModal
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={async (value) => {
            try {
              await api('PATCH', `/games/${game.id}/adaptation/params/${editing.cell.id}`, { value });
              notify(`${editing.row.productName}: ${paramLabel(editing.key)} изменён вручную — записано в журнал`, 'model');
              setEditing(null);
              onChanged();
            } catch (e: any) {
              notify(e.message, 'error');
            }
          }}
        />
      )}

      {confirmReset && (
        <Modal
          title={confirmReset.productId ? `Сбросить веса «${confirmReset.name}»?` : 'Сбросить всю адаптацию?'}
          onClose={() => setConfirmReset(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmReset(null)}>
                Отмена
              </button>
              <button
                className="btn btn-danger"
                onClick={async () => {
                  const pid = confirmReset.productId;
                  setConfirmReset(null);
                  await reset(pid);
                }}
              >
                Сбросить
              </button>
            </>
          }
        >
          <p>
            {confirmReset.productId
              ? 'Тренд, факторы дней недели, страховой запас и наценка этого товара вернутся к начальным значениям во всех точках.'
              : 'Все выученные веса вернутся к начальным значениям (тренд и дни недели = 1.00, запас = 1.20), правила обучения — к значениям по умолчанию.'}
          </p>
          <p className="muted small" style={{ marginTop: 8 }}>
            Деньги, товары и история продаж не меняются. Журнал изменений сохраняется — сброс тоже будет в нём записан.
          </p>
        </Modal>
      )}
    </div>
  );
}

function Heat({ cell, truth, onClick }: { cell?: ParamCell; truth?: number; onClick: () => void }) {
  if (!cell) return <span className="faint">—</span>;
  const delta = cell.value - cell.initialValue;
  const alpha = Math.min(0.55, Math.abs(delta) * 1.2);
  const bg = delta >= 0 ? `rgba(112, 70, 214, ${alpha})` : `rgba(201, 53, 43, ${alpha * 0.8})`;
  return (
    <span
      className="heat"
      style={{ background: Math.abs(delta) < 0.005 ? '#f4f5f7' : bg, color: alpha > 0.35 ? '#fff' : undefined }}
      onClick={onClick}
      title={`Начальное ${num(cell.initialValue)} · диапазон ${cell.min}–${cell.max}${cell.updatedDay ? ` · изменён в день ${cell.updatedDay}` : ''}`}
    >
      {num(cell.value)}
      {truth !== undefined && <span className="truth">{num(truth)}</span>}
    </span>
  );
}

function EditParamModal({ editing, onClose, onSave }: { editing: { row: ParamRow; key: string; cell: ParamCell }; onClose: () => void; onSave: (v: number) => void }) {
  const [value, setValue] = useState(String(editing.cell.value));
  const v = Number(value);
  return (
    <Modal
      title={`${editing.row.productName}: ${paramLabel(editing.key)}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!Number.isFinite(v)} onClick={() => onSave(v)}>
            Сохранить
          </button>
        </>
      }
    >
      <p className="muted">
        Ручная правка веса — так можно «подсказать» модели (например, ожидается акция). Значение будет ограничено диапазоном {editing.cell.min}–{editing.cell.max}, изменение
        попадёт в журнал с пометкой «вручную», а модель продолжит учиться с нового значения.
      </p>
      <div className="row" style={{ marginTop: 12 }}>
        <input className="input" style={{ width: 120 }} type="number" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        <span className="muted small">
          сейчас {num(editing.cell.value, 3)}, начальное {num(editing.cell.initialValue)}
        </span>
      </div>
    </Modal>
  );
}

function RulesCard({ config, gameId, notify, onChanged }: { config: ConfigResponse; gameId: string; notify: Notify; onChanged: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => setDraft({}), [config]);
  const keys = Object.keys(config.limits) as Array<keyof Rules>;
  const changed = keys.filter((k) => draft[k] !== undefined && Number(draft[k]) !== config.rules[k]);

  async function save() {
    const patch = Object.fromEntries(changed.map((k) => [k, Number(draft[k])]));
    try {
      await api('PATCH', `/games/${gameId}/adaptation/config`, patch);
      notify('Правила обучения обновлены — изменение записано в журнал', 'model');
      onChanged();
    } catch (e: any) {
      notify(e.message, 'error');
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3>Правила обучения</h3>
          <div className="card-sub">Можно менять на лету: например, увеличить скорость обучения и посмотреть, как быстрее (но шумнее) двигаются веса.</div>
        </div>
        <button className="btn btn-primary" disabled={!changed.length} onClick={save}>
          Сохранить
        </button>
      </div>
      <table className="data">
        <tbody>
          {keys.map((k) => {
            const lim = config.limits[k];
            return (
              <tr key={k}>
                <td>
                  {lim.label}
                  <div className="small faint">
                    по умолчанию {config.defaults[k]} · {lim.min}–{lim.max}
                  </div>
                </td>
                <td className="num">
                  <input
                    className={`input input-num ${changed.includes(k) ? 'changed' : ''}`}
                    type="number"
                    step="0.01"
                    min={lim.min}
                    max={lim.max}
                    value={draft[k] ?? String(config.rules[k])}
                    onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
