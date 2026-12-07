'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { DayReport, GameState } from '@/lib/types';
import { rub, signedRub } from '@/lib/format';
import { AdaptationTab } from '@/components/AdaptationTab';
import { ChartsTab } from '@/components/ChartsTab';
import { LedgerTab } from '@/components/LedgerTab';
import { ReportTab } from '@/components/ReportTab';
import { ShopTab } from '@/components/ShopTab';
import { StagePanel } from '@/components/StagePanel';
import { Welcome } from '@/components/Welcome';
import { Modal, Toast, ToastKind, Toasts } from '@/components/ui';

type Tab = 'shop' | 'report' | 'adaptation' | 'ledger' | 'charts';

export default function Home() {
  const [game, setGame] = useState<GameState | null | undefined>(undefined); // undefined = loading, null = no game
  const [tab, setTab] = useState<Tab>('shop');
  const [lastReport, setLastReport] = useState<DayReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [debug, setDebug] = useState(false);
  const [rev, setRev] = useState(0); // bump to make tabs refetch
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [modal, setModal] = useState<null | 'upgrade' | 'newgame'>(null);
  const [unseenEvents, setUnseenEvents] = useState(0);
  const [newSeed, setNewSeed] = useState('');
  const toastId = useRef(0);

  const notify = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, kind }]); // at most 3 on screen
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4500);
  }, []);

  const refresh = useCallback(async (id?: string) => {
    const g = id ? await api<GameState>('GET', `/games/${id}`) : await api<GameState>('GET', '/games/current');
    setGame(g);
    setRev((r) => r + 1);
    return g;
  }, []);

  useEffect(() => {
    setDebug(localStorage.getItem('debug') === '1');
    refresh().catch((e) => {
      if (e instanceof ApiError && e.status === 404) setGame(null);
      else {
        setGame(null);
        notify(`API недоступно: ${e.message}`, 'error');
      }
    });
  }, [refresh, notify]);

  /** Wrap an action: disable buttons, show errors as toasts. */
  async function act<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    try {
      return await fn();
    } catch (e: any) {
      notify(e.message ?? String(e), 'error');
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function newGame(seed?: number) {
    await act(async () => {
      const g = await api<GameState>('POST', '/games', seed !== undefined ? { seed } : {});
      setGame(g);
      setLastReport(null);
      setTab('shop');
      setRev((r) => r + 1);
      notify(`Новая игра (seed ${g.seed}). Закупите товар и откройте первый день!`, 'good');
    }).catch(() => {});
  }

  if (game === undefined) return <div className="loading">Загрузка…</div>;
  if (game === null)
    return (
      <div className="app">
        <Welcome onStart={newGame} busy={busy} />
        <Toasts toasts={toasts} />
      </div>
    );

  const g = game;

  async function buy(locationId: string, items: Array<{ productId: string; qty: number }>) {
    const res = await act(() => api<{ total: number; lines: unknown[] }>('POST', `/games/${g.id}/purchases`, { locationId, items }));
    if (res) notify(`Закуплено ${res.lines.length} поз. на ${rub(res.total)}`);
  }

  async function savePrices(locationId: string, prices: Array<{ productId: string; price: number }>) {
    const res = await act(() => api<{ changed: unknown[] }>('PUT', `/games/${g.id}/prices`, { locationId, prices }));
    if (res?.changed.length) notify(`Цены обновлены: ${res.changed.length}`);
  }

  async function runDay() {
    const report = await act(() => api<DayReport>('POST', `/games/${g.id}/days/run`));
    if (!report) return;
    setLastReport(report);
    setUnseenEvents(report.adaptationEvents.length);
    await refresh(g.id);
    setTab('report');
    notify(`День ${report.day}: прибыль ${signedRub(report.totals.netProfit)}, касса ${rub(report.cashEnd)}`, report.totals.netProfit >= 0 ? 'good' : 'error');
    if (report.adaptationEvents.length) notify(`Модель скорректировала ${report.adaptationEvents.length} вес(ов) — см. «Чему модель научилась»`, 'model');
  }

  async function upgrade() {
    setModal(null);
    await act(async () => {
      const s = await api<GameState>('POST', `/games/${g.id}/upgrade`);
      setGame(s);
      setRev((r) => r + 1);
      notify(`Поздравляем! Теперь у вас «${s.stageTitle}». Открыто: ${s.stageUnlocks.join(', ')}`, 'good');
    }).catch(() => {});
  }

  async function openBranch() {
    await act(async () => {
      const s = await api<GameState>('POST', `/games/${g.id}/locations`, {});
      setGame(s);
      setRev((r) => r + 1);
      notify(`Открыт «${s.locations[s.locations.length - 1].name}». Он стартует с весами основного магазина (перенос опыта).`, 'good');
    }).catch(() => {});
  }

  async function automation(patch: { autoReorder?: boolean; autoPricing?: boolean }) {
    await act(async () => {
      const s = await api<GameState>('PATCH', `/games/${g.id}/automation`, patch);
      setGame(s);
      const [name, on] = patch.autoReorder !== undefined ? ['Автозаказ', patch.autoReorder] : ['Автоцены', patch.autoPricing];
      notify(`${name} ${on ? 'включён(ы)' : 'выключен(ы)'}`);
    }).catch(() => {});
  }

  function toggleDebug() {
    localStorage.setItem('debug', debug ? '0' : '1');
    setDebug(!debug);
  }

  const tabs: Array<[Tab, string, React.ReactNode?]> = [
    ['shop', '🏪 Магазин'],
    ['report', '📋 Отчёт дня'],
    ['adaptation', '🧠 Адаптация', unseenEvents ? <span className="chip chip-model badge">{unseenEvents}</span> : null],
    ['ledger', '📒 Журнал'],
    ['charts', '📈 Графики'],
  ];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">₽</span> От ларька до сети
        </div>
        <span className="chip chip-accent stage-chip">{g.stageTitle}</span>
        <div className="topbar-stat">
          <span className="label">День</span>
          <span className="value">
            {g.day} · {g.weekdayName}
          </span>
        </div>
        <div className="topbar-stat">
          <span className="label">Касса</span>
          <span className={`value ${g.cash < g.fixedCostsPerDay * 2 ? 'bad' : ''}`}>{rub(g.cash)}</span>
        </div>
        <div className="topbar-stat">
          <span className="label">Постоянные расходы</span>
          <span className="value">{rub(g.fixedCostsPerDay)}/день</span>
        </div>
        <div className="spacer" />
        <label className="toggle small" title="Показать скрытую модель рынка: истинный спрос и «правильные» веса. Модель адаптации их не видит.">
          <input type="checkbox" checked={debug} onChange={toggleDebug} /> Отладка: истинный спрос
        </label>
        <button className="btn btn-sm" onClick={() => setModal('newgame')}>
          Новая игра
        </button>
      </header>

      {g.status === 'BANKRUPT' && (
        <div className="banner banner-bad" style={{ marginBottom: 16 }}>
          <span>💸</span>
          <div>
            <b>Банкротство.</b> Касса ушла в минус после оплаты аренды и зарплаты. Отчёты и журнал доступны для анализа.{' '}
            <button className="btn btn-sm" onClick={() => setModal('newgame')}>
              Начать заново
            </button>
          </div>
        </div>
      )}

      <StagePanel game={g} busy={busy} onUpgrade={() => setModal('upgrade')} onOpenBranch={openBranch} onAutomation={automation} />

      <nav className="tabs" style={{ marginTop: 16 }}>
        {tabs.map(([id, label, badge]) => (
          <button
            key={id}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => {
              setTab(id);
              if (id === 'adaptation') setUnseenEvents(0);
            }}
          >
            {label}
            {badge}
          </button>
        ))}
      </nav>

      {tab === 'shop' && <ShopTab game={g} busy={busy} onBuy={buy} onSavePrices={savePrices} onRunDay={runDay} />}
      {tab === 'report' && (
        <ReportTab
          game={g}
          lastReport={lastReport}
          debug={debug}
          onOpenAdaptation={() => {
            setTab('adaptation');
            setUnseenEvents(0);
          }}
        />
      )}
      {tab === 'adaptation' && <AdaptationTab game={g} debug={debug} rev={rev} notify={notify} onChanged={() => refresh(g.id)} />}
      {tab === 'ledger' && <LedgerTab game={g} rev={rev} notify={notify} />}
      {tab === 'charts' && <ChartsTab game={g} rev={rev} debug={debug} notify={notify} />}

      {tab === 'report' && (
        <div style={{ marginTop: 16 }}>
          <button className="btn btn-primary" onClick={() => setTab('shop')}>
            ← К закупке на день {g.day}
          </button>
        </div>
      )}

      {modal === 'upgrade' && g.upgrade && (
        <Modal
          title={`Расшириться до «${g.upgrade.title}»?`}
          onClose={() => setModal(null)}
          actions={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Отмена
              </button>
              <button className="btn btn-primary" onClick={upgrade}>
                Расшириться за {rub(g.upgrade.cost)}
              </button>
            </>
          }
        >
          <p>
            Списание: <b>{rub(g.upgrade.cost)}</b> (проводка «Расширение» в журнале). Откроется: {g.upgrade.unlocks.join(', ')}.
          </p>
          <p className="muted small" style={{ marginTop: 8 }}>
            {g.stage === 'KIOSK'
              ? 'Магазин больше ларька: посещаемость ×1.5 (прогноз вырастет автоматически), но аренда 900 ₽ и зарплата 600 ₽ в день. Новые товары начинают с нейтральных весов (1.00) — модели придётся изучить их спрос.'
              : 'Стадия «Сеть» открывает филиалы и автоцены. Филиал наследует выученные веса основного магазина.'}
          </p>
        </Modal>
      )}

      {modal === 'newgame' && (
        <Modal
          title="Начать новую игру?"
          onClose={() => setModal(null)}
          actions={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Отмена
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setModal(null);
                  newGame(newSeed ? Number(newSeed) : undefined);
                  setNewSeed('');
                }}
              >
                Новая игра
              </button>
            </>
          }
        >
          <p>Текущая игра останется в базе, но интерфейс переключится на новую (ларёк, 3 000 ₽, все веса модели = начальные).</p>
          <div className="row" style={{ marginTop: 12 }}>
            <input className="input" style={{ width: 200 }} type="number" placeholder="seed (необязательно)" value={newSeed} onChange={(e) => setNewSeed(e.target.value)} />
            <span className="small muted">Одинаковый seed → одинаковый спрос.</span>
          </div>
        </Modal>
      )}

      <Toasts toasts={toasts} />
    </div>
  );
}
