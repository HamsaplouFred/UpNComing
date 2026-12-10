import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Chivo_Mono } from "next/font/google";
import Link from "next/link";
import { NavLinks, type NavGroup } from "@/components/NavLinks";
import { WalletButton } from "@/components/WalletButton";
import "./globals.css";

// One chunky, friendly family for display and text (it shifts its optical size by itself), plus a mono for figures.
const sans = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz", "wdth"], variable: "--font-brico", display: "swap" });
const mono = Chivo_Mono({ subsets: ["latin"], variable: "--font-chivo-mono", display: "swap" });

const SITE_URL = process.env.SITE_URL || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "UpNComing: discover onchain startups on Solana, checked", template: "%s · UpNComing" },
  description:
    "Discover early-stage onchain startups raising on Solana. We check the team, what they ship, and what the token and treasury hold, with a source for every fact.",
  openGraph: { siteName: "UpNComing", type: "website", images: [{ url: "/og.jpg", width: 1200, height: 750, alt: "UpNComing: Discover. Understand. Fund. A tunnel of real Solana startup sites" }] },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fff7e8",
};

// The menu follows the slogan; the reference pages (coverage, methodology, about) live in the footer.
const NAV: NavGroup[] = [
  {
    label: "Discover",
    items: [
      { href: "/discover", label: "All raises", note: "Every startup, newest first" },
      { href: "/changes", label: "What changed", note: "Facts that moved this week" },
      { href: "/radar", label: "Radar", note: "Projects people are posting about" },
    ],
  },
  {
    label: "Understand",
    items: [
      { href: "/market", label: "Overview", note: "Raised, valued, still building" },
      { href: "/survival", label: "Survival", note: "Which raises are still alive" },
      { href: "/people", label: "People", note: "Team track records" },
      { href: "/compare", label: "Compare", note: "Up to three side by side" },
    ],
  },
  {
    label: "Fund",
    items: [
      { href: "/fund", label: "People's fund", note: "Swap fees paid back to holders" },
      { href: "/wallet", label: "Check my bag", note: "Paste a wallet" },
      { href: "/watchlist", label: "Watchlist", note: "Projects you starred" },
    ],
  },
];

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "UpNComing", url: SITE_URL },
    { "@type": "Organization", name: "UpNComing", url: SITE_URL, logo: `${SITE_URL}/brand/dig.svg` },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <header className="site-header" style={{ viewTransitionName: "site-header" }}>
          <div className="site-frame site-header-row">
            <Link href="/" className="wordmark no-underline" aria-label="UpNComing, back to the tunnel">
              {/* eslint-disable-next-line @next/next/no-img-element -- static SVG logo; next/image needs a loader on Workers */}
              <img src="/brand/upncoming-horizontal-on-dark.svg" alt="UpNComing" width={194} height={36} className="wordmark-logo" />
            </Link>
            <nav aria-label="Main">
              <NavLinks groups={NAV} />
            </nav>
            <WalletButton />
          </div>
        </header>
        <main id="main" className="site-frame py-10">
          {children}
        </main>
        <footer className="site-footer dark">
          <div className="site-frame">
            <div className="footer-grid">
              <p className="max-w-md">
                <strong className="font-medium text-text">Not financial advice.</strong> We show what can be checked and where it
                came from. Nobody can pay to change a score, flag or fact.
              </p>
              <ul className="footer-links">
                <li><Link href="/coverage" className="nav-link">Coverage</Link></li>
                <li><Link href="/methodology" className="nav-link">Methodology</Link></li>
                <li><Link href="/about" className="nav-link">About</Link></li>
                <li><Link href="/corrections" className="nav-link">Corrections</Link></li>
              </ul>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- decorative SVG wordmark */}
            <img src="/brand/upncoming-wordmark-on-dark.svg" alt="" aria-hidden className="footer-mark" width={1356} height={310} />
          </div>
        </footer>
      </body>
    </html>
  );
}
