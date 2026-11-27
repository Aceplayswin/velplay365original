import { Inter, Outfit } from 'next/font/google';
import { BrandProvider } from '../hooks/useBranding';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit' });

export const metadata = {
  title: 'Affiliate Manager',
  description: 'Look after the affiliates assigned to you.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${inter.variable} ${outfit.variable}`}>
      <body className="font-sans antialiased">
        <BrandProvider>{children}</BrandProvider>
      </body>
    </html>
  );
}
