import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-50">
      <header className="border-b border-slate-200 dark:border-slate-800 sticky top-0 z-40 bg-white/80 dark:bg-slate-950/80 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 font-bold text-lg">
            <ShieldCheck className="w-6 h-6 text-blue-600" />
            <span>FraudGate</span>
          </Link>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <Link href="/#how-it-works" className="hover:text-slate-950 dark:hover:text-white">
              How it works
            </Link>
            <Link href="/pricing" className="hover:text-slate-950 dark:hover:text-white">
              Pricing
            </Link>
            <Link href="/docs" className="hover:text-slate-950 dark:hover:text-white">
              Docs
            </Link>
            <Link href="/demo" className="hover:text-slate-950 dark:hover:text-white">
              Demo Store
            </Link>
          </nav>
          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="text-sm font-medium text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white px-3 py-1.5"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 px-4 py-2 rounded-md"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-slate-200 dark:border-slate-800 py-8 text-sm text-slate-500">
        <div className="max-w-6xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <span>FraudGate — Self-Hosted Fraud & Abuse Detection</span>
          </div>
          <div className="flex gap-6">
            <Link href="/docs" className="hover:underline">Docs</Link>
            <Link href="/pricing" className="hover:underline">Pricing</Link>
            <Link href="/demo" className="hover:underline">Demo Store</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
