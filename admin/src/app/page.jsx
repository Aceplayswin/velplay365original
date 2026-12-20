'use client';

import {
  Users,
  UserPlus,
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  Wallet,
} from 'lucide-react';
import {
  AdminShell,
  Card,
  StatCard,
  useAdminData,
  inr,
} from '@/components/admin/AdminShell';
import TrendsChart from '@/components/admin/TrendsChart';
import DashboardTables from '@/components/admin/DashboardTables';

// Stat cards wrap and grow: each card is at least ~10rem wide and the cards
// in a row (the last one included) stretch to fill it. Every row is full at
// any width: 2 per row on phones, all 7 in one row on wide screens, with no
// empty slots in between (fixed grid columns left 3+3+1 or 4+3 gaps).
const CARD_ROW = 'flex flex-wrap gap-2 sm:gap-3';
const CARD_ITEM = 'flex-[1_1_9.5rem] sm:flex-[1_1_11rem]';

export default function AdminDashboardPage() {
  const { data: stats, loading } = useAdminData('/api/v1/admin/dashboard');
  const { data: charts } = useAdminData('/api/v1/admin/dashboard/charts');
  const { data: tables } = useAdminData('/api/v1/admin/dashboard/tables');

  const cards = stats
    ? [
        { label: 'Today Active Player', value: stats.activePlayers ?? 0, icon: Activity, accent: 'brand' },
        { label: 'Last Hour Active Players', value: stats.activePlayersLastHour ?? 0, icon: Clock, accent: 'rose' },
        { label: 'Today: New Players', value: stats.signupsToday ?? 0, icon: UserPlus, accent: 'emerald', hint: `Yesterday: ${stats.signupsYesterday ?? 0}` },
        { label: 'Player Count', value: stats.totalUsers ?? 0, icon: Users, accent: 'sky', hint: `Total Player Deposits: ${stats.depositingPlayers ?? 0}` },
        { label: 'Total Balance', value: inr(stats.totalLiability), icon: Wallet, accent: 'indigo' },
        { label: 'Today: Sum of Deposits', value: inr(stats.depositsToday.amount), icon: ArrowDownToLine, accent: 'emerald', hint: `Player Deposits: ${stats.depositsToday.players ?? 0} · Deposit Count: ${stats.depositsToday.count ?? 0}` },
        { label: 'Today: Sum of Withdrawals', value: inr(stats.withdrawalsToday.amount), icon: ArrowUpFromLine, accent: 'rose', hint: `Player Withdrawals: ${stats.withdrawalsToday.players ?? 0} · Withdrawals Count: ${stats.withdrawalsToday.count ?? 0}` },
      ]
    : [];

  return (
    <AdminShell title="Dashboard" subtitle="Real-time overview of your platform">
      {loading && !stats ? (
        <div className={CARD_ROW}>
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className={`h-[5rem] animate-pulse rounded-lg border border-slate-800 bg-slate-900 ${CARD_ITEM}`} />
          ))}
        </div>
      ) : (
        <div className={CARD_ROW}>
          {cards.map((c) => (
            <StatCard key={c.label} {...c} className={CARD_ITEM} />
          ))}
        </div>
      )}

      <Card className="mt-3 p-3 sm:mt-4 sm:p-4">
        <h2 className="font-display text-sm font-bold text-white">Trends Graph For Last 7 Days</h2>
        {charts ? (
          <div className="mt-2">
            <TrendsChart data={charts.series} />
          </div>
        ) : (
          <div className="mt-2 h-[16rem] animate-pulse rounded-lg bg-slate-800/60" />
        )}
      </Card>

      <DashboardTables data={tables} />
    </AdminShell>
  );
}
