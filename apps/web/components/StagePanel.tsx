'use client';
import { GameState } from '@/lib/types';
import { rub } from '@/lib/format';
import { Progress } from './ui';

interface Props {
  game: GameState;
  busy: boolean;
  onUpgrade: () => void;
  onOpenBranch: () => void;
  onAutomation: (patch: { autoReorder?: boolean; autoPricing?: boolean }) => void;
}

const STAGES: Array<{ id: GameState['stage']; title: string }> = [
  { id: 'KIOSK', title: 'Ларёк' },
  { id: 'STORE', title: 'Магазин' },
  { id: 'CHAIN', title: 'Сеть' },
];

export function StagePanel({ game, busy, onUpgrade, onOpenBranch, onAutomation }: Props) {
  const idx = STAGES.findIndex((s) => s.id === game.stage);
  const up = game.upgrade;
  return (
    <div className="card">
      <div className="grid-3" style={{ alignItems: 'start' }}>
        <div>
          <div className="row" style={{ gap: 6, marginBottom: 8 }}>
            {STAGES.map((s, i) => (
              <span key={s.id} className={`chip stage-chip ${i === idx ? 'chip-accent' : i < idx ? 'chip-good' : ''}`}>
                {i < idx ? '✓ ' : i === idx ? '● ' : ''}
                {s.title}
              </span>
            ))}
          </div>
          <div className="small muted">Открыто: {game.stageUnlocks.join(' · ')}</div>
        </div>

        <div>
          {up ? (
            <>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>
                Следующая стадия: {up.title} <span className="muted small">(откроет: {up.unlocks.join(', ')})</span>
              </div>
              <div className="small muted">
                Дней отработано: {game.daysPlayed} / {up.minDaysPlayed}
              </div>
              <Progress value={game.daysPlayed} max={up.minDaysPlayed} />
              <div className="small muted" style={{ marginTop: 6 }}>
                Касса: {rub(game.cash)} / {rub(up.cashNeeded)}{' '}
                <span className="faint">
                  ({rub(up.cost)} расширение + {rub(up.workingCapital)} на закупки)
                </span>
              </div>
              <Progress value={game.cash} max={up.cashNeeded} />
              <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={!up.eligible || busy} onClick={onUpgrade} title={up.missing.join('; ')}>
                ⬆ Расшириться до «{up.title}» за {rub(up.cost)}
              </button>
            </>
          ) : game.branch ? (
            <>
              <div style={{ fontWeight: 650, marginBottom: 6 }}>
                Филиалы: {game.branch.count} / {game.branch.max}
              </div>
              <div className="small muted">
                Открытие: {rub(game.branch.cost)} + {rub(game.branch.workingCapital)} на закупки. Новый филиал получает выученные веса основного магазина.
              </div>
              <Progress value={game.cash} max={game.branch.cashNeeded} />
              <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={!game.branch.canOpen || busy} onClick={onOpenBranch} title={game.branch.missing.join('; ')}>
                ＋ Открыть филиал
              </button>
              {!game.branch.canOpen && <div className="small muted" style={{ marginTop: 4 }}>{game.branch.missing.join('; ')}</div>}
            </>
          ) : null}
        </div>

        <div>
          <div style={{ fontWeight: 650, marginBottom: 6 }}>Автоматизация</div>
          <label className="toggle" style={{ opacity: game.canAutoReorder ? 1 : 0.5 }}>
            <input type="checkbox" checked={game.autoReorder} disabled={!game.canAutoReorder || busy} onChange={(e) => onAutomation({ autoReorder: e.target.checked })} />
            <span>
              Автозаказ {!game.canAutoReorder && <span className="small muted">🔒 с «Магазина»</span>}
              <div className="small muted">закупка до ⌈прогноз × страховой запас⌉</div>
            </span>
          </label>
          <label className="toggle" style={{ opacity: game.canAutoPricing ? 1 : 0.5, marginTop: 8 }}>
            <input type="checkbox" checked={game.autoPricing} disabled={!game.canAutoPricing || busy} onChange={(e) => onAutomation({ autoPricing: e.target.checked })} />
            <span>
              Автоцены {!game.canAutoPricing && <span className="small muted">🔒 с «Сети»</span>}
              <div className="small muted">цена = себестоимость × выученная наценка</div>
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}
