import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/ja.json';

/** 部品のテストで、画面の文言を渡す（本番では src/app/layout.tsx） */
export function WithMessages({ children }: { children?: ReactNode }) {
  return (
    <NextIntlClientProvider locale="ja" messages={messages} timeZone="Asia/Tokyo">
      {children}
    </NextIntlClientProvider>
  );
}
