import './globals.css';
import ClientBoot from './ClientBoot.js';

export const metadata = {
  title: 'Blip — Temp Gmail & Permanent Email',
  description: 'Generate a temporary @gmail.com address with its own inbox, auto-delete messages after 24h, and create searchable permanent email addresses.',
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
