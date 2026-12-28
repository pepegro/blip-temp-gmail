import './globals.css';
import ClientBoot from './ClientBoot.js';

export const metadata = {
  title: 'Blip — Temp Gmail Inbox',
  description: 'Generate a temporary @gmail.com address with its own inbox; messages auto-delete after 24 hours.',
  icons: { icon: '/icons/icon32.png' }
};

export default function RootLayout({ children }) {
  const apiBase = process.env.NEXT_PUBLIC_BLIP_API_BASE || '';
  return (
    <html lang="en" className="blip-html">
      <head>
        <link rel="stylesheet" href="/app.css" />
        <script dangerouslySetInnerHTML={{ __html: `window.BLIP_API_BASE=${JSON.stringify(apiBase)};` }} />
      </head>
      <body className="is-full">
        {children}
        <ClientBoot />
      </body>
    </html>
  );
}
