import type { Metadata } from 'next';
import Link from 'next/link';
import { M_PLUS_Rounded_1c } from 'next/font/google';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

const rounded = M_PLUS_Rounded_1c({ subsets: ['latin'], weight: ['500', '800'], display: 'swap', preload: false });

export const metadata: Metadata = {
  description: 'Put animated characters on your chess pieces on Lichess and Chess.com. A free fan project; build your own browser extension here.',
  robots: { index: true, follow: true, noimageindex: true },
  verification: { google: '_P8KUgtwSzkXTeJesObCE0q0Q2-3Bqt-3e6ZNdfdh8g' }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/sprites/index.bin" as="fetch" crossOrigin="anonymous" />
      </head>
      <body className={rounded.className}>
        <header className="top">
          <Link href="/" className="brand">ChessDerby</Link>
          <nav aria-label="Pages">
            <Link href="/">Build</Link>
            <Link href="/gallery">Gallery</Link>
            <Link href="/credits">Credits &amp; legal</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          An unofficial fan project. The characters belong to Cygames, Inc.; it is not affiliated with or endorsed by Cygames, Lichess or Chess.com.
          <Link href="/credits">Credits, sources and takedown</Link>
        </footer>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
