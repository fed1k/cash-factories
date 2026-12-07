'use client';
import { useState } from 'react';

export function Welcome({ onStart, busy }: { onStart: (seed?: number) => void; busy: boolean }) {
  const [seed, setSeed] = useState('');
  return (
    <div className="welcome">
      <h1>От ларька до торговой сети</h1>
      <p className="muted" style={{ fontSize: 15 }}>
        Вы открываете ларёк с 3 000 ₽ в кассе. Закупайте товар, ставьте цены и открывайте магазин день за днём. Система прогнозирует спрос и{' '}
        <b className="model">учится на ваших продажах</b>: замечает, что молоко лучше берут по пятницам, а чипсы набирают популярность, — и объясняет каждое
        изменение.
      </p>
      <div className="steps">
        <div className="step">
          <b>1. Ларёк</b>
          <span className="muted small">4 товара, всё вручную. Прогноз подсказывает, сколько закупить.</span>
        </div>
        <div className="step">
          <b>2. Магазин</b>
          <span className="muted small">8 товаров, аренда и персонал. Открывается автозаказ по прогнозу.</span>
        </div>
        <div className="step">
          <b>3. Сеть</b>
          <span className="muted small">Филиалы, автоцены и сводный отчёт.</span>
        </div>
      </div>
      <div className="card">
        <div className="row">
          <button className="btn btn-primary btn-big" onClick={() => onStart(seed ? Number(seed) : undefined)} disabled={busy}>
            Начать игру
          </button>
          <input className="input" style={{ width: 200 }} type="number" placeholder="seed (необязательно)" value={seed} onChange={(e) => setSeed(e.target.value)} />
          <span className="small muted">Одинаковый seed → одинаковый спрос покупателей (удобно для демо и проверки).</span>
        </div>
      </div>
    </div>
  );
}
