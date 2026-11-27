import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="font-display text-2xl font-bold text-slate-900">Page not found</h1>
      <p className="text-slate-500">That page does not exist.</p>
      <Link href="/dashboard" className="font-semibold text-brand-800 hover:underline">
        Go to the dashboard
      </Link>
    </div>
  );
}
