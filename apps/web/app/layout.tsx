import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'От ларька до торговой сети',
  description: 'Игра про магазин, бухгалтерию и автоматизацию с объяснимым адаптивным прогнозом спроса',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
