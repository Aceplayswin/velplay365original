import localFont from 'next/font/local';
import { BrandProvider } from '../hooks/useBranding';
import './globals.css';

// Roboto backs the `font-sans` Tailwind family, declared in tailwind.config.js
// as var(--font-roboto). Loading it here is what makes that variable defined;
// without it every screen silently falls back to system-ui.
//
// Self-hosted, not next/font/google: the Google loader downloads the font at
// build time, and a bad Google Fonts response on the CI runner failed the
// whole build ("Cannot read properties of null (reading '1')" in
// next/font/google/loader.js). The file is Google's Roboto v51 Latin variable
// woff2 (one file covers weights 400–700).
const roboto = localFont({
  src: './fonts/roboto-latin-variable.woff2',
  weight: '400 700',
  style: 'normal',
  display: 'swap',
  variable: '--font-roboto',
});

export const metadata = {
  title: 'Agent Panel',
  description:
    'Downline console for agents — sport analysis, clients, players, '
    + 'credit and P&L reporting.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={roboto.variable} suppressHydrationWarning>
      <body className="bg-shell-bg font-sans text-ink antialiased">
        <BrandProvider>{children}</BrandProvider>
      </body>
    </html>
  );
}
