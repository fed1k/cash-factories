const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export const rub = (x: number) => `${money.format(x)} ₽`;
export const signedRub = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${money.format(Math.abs(x))} ₽`;
export const num = (x: number, d = 2) => x.toFixed(d);
export const pct = (x: number) => `${x > 0 ? '+' : ''}${Math.round(x)}%`;

export const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const dowOf = (day: number) => (((day - 1) % 7) + 7) % 7;

export const LEDGER_LABEL: Record<string, string> = {
  PURCHASE: 'Закупка',
  SALE: 'Продажа',
  RENT: 'Аренда',
  SALARY: 'Зарплата',
  WRITEOFF: 'Списание',
  UPGRADE: 'Расширение',
  LOCATION_OPEN: 'Открытие точки',
};

export function paramLabel(key: string): string {
  if (key.startsWith('WEEKDAY_')) return `фактор «${WEEKDAY_SHORT[Number(key.slice(8))]}»`;
  if (key.startsWith('config.')) return 'правило';
  return ({ TREND: 'тренд', SAFETY: 'страховой запас', MARKUP: 'наценка', ALL: 'все параметры' } as Record<string, string>)[key] ?? key;
}

/** Same formula as the API (domain/forecast.ts) — used to preview the forecast when the player edits a price. */
export const priceFactor = (price: number, refPrice: number, e: number) => (price > 0 ? Math.pow(price / refPrice, -e) : 1);
