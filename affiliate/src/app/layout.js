import { Inter, Outfit } from 'next/font/google';
import { BrandProvider } from '../hooks/useBranding';
import './globals.css';

// Outfit backs the `font-display` Tailwind family and Inter backs `font-sans`.
// Both are declared in tailwind.config.js as var(--font-inter) / var(--font-outfit);
// until these were loaded those variables were undefined, so every heading
// silently fell back to system-ui.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit' });

export const metadata = {
  title: 'Affiliates',
  description:
    'Partner portal for the affiliate programme — tracking links, '
    + 'referrals, commission and payouts.',
  icons: {
    icon: [{ url: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
    apple: [{ url: '/icon-512.png', sizes: '512x512' }],
  },
  // Lets partners install the portal to their home screen.
  manifest: '/manifest.webmanifest',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${inter.variable} ${outfit.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <BrandProvider>{children}</BrandProvider>
      </body>
    </html>
  );
}
