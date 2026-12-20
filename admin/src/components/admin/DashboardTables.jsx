'use client';

/**
 * The dashboard breakdown tables. A small local table primitive is used rather
 * than the full DataTable — these are static, unpaginated, read-only panels.
 */

import { Card, inr, fmtTime } from '@/components/admin/AdminShell';

const num = (n) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Seconds included: two rows landing in the same minute must stay orderable.
const time = (s) => fmtTime(s);

function Panel({ title, columns, rows, renderRow }) {
  return (
    <Card className="min-w-0 p-3 sm:p-5 lg:p-6">
      <h2 className="font-display text-sm font-bold sm:text-lg text-white">{title}</h2>
      <div className="-mx-3 mt-3 overflow-x-auto px-3 sm:mx-0 sm:mt-4 sm:px-0">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c}
                  className="border border-slate-800 bg-slate-800/50 whitespace-nowrap px-2.5 py-2 text-left text-xs sm:px-3 sm:py-2.5 font-semibold text-slate-300"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="border border-slate-800 px-3 py-4 text-center text-slate-500"
                >
                  No Records Found
                </td>
              </tr>
            ) : (
              rows.map((r, i) => (
                <tr key={r.id ?? r.date ?? r.userId ?? i} className="odd:bg-slate-900/40">
                  {renderRow(r, i).map((cell, j) => (
                    <td key={j} className="whitespace-nowrap border border-slate-800 px-2.5 py-2 text-xs text-slate-300 sm:px-3 sm:py-2.5 sm:text-sm">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default function DashboardTables({ data }) {
  const d = data ?? {};

  return (
    <div className="mt-3 grid gap-3 sm:mt-4 sm:gap-4 lg:grid-cols-2">
      <Panel
        title="Deposits Last 7 Days"
        columns={['Date', 'Amount (₹)', 'Deposit Count', 'Average']}
        rows={d.deposits ?? []}
        renderRow={(r) => [r.date, num(r.amount), r.count, num(r.average)]}
      />

      <Panel
        title="Withdrawals Last 7 Days"
        columns={['Date', 'Amount (₹)', 'Withdrawals Count', 'Average']}
        rows={d.withdrawals ?? []}
        renderRow={(r) => [r.date, num(r.amount), r.count, num(r.average)]}
      />

      <Panel
        title="Registered Members Last 7 Days"
        columns={['Date', 'Count', 'Had Deposit', 'Conversion Rate']}
        rows={d.registered ?? []}
        renderRow={(r) => [r.date, r.count, r.hadDeposit, num(r.conversionRate)]}
      />

      <Panel
        title="Deposit Count Top 10 Today"
        columns={['#', 'Player', 'Count', 'Total Deposit']}
        rows={d.depositCountTop ?? []}
        renderRow={(r, i) => [i + 1, r.player, r.count, inr(r.total)]}
      />

      <Panel
        title="Deposit Max Top 10 Today"
        columns={['#', 'Player', 'Amount (₹)', 'Time', 'Deposit Method']}
        rows={d.depositMaxTop ?? []}
        renderRow={(r, i) => [i + 1, r.player, num(r.amount), time(r.time), r.method]}
      />

      <Panel
        title="Withdraw Count Top 10 Today"
        columns={['#', 'Player', 'Count', 'Total Withdraw']}
        rows={d.withdrawCountTop ?? []}
        renderRow={(r, i) => [i + 1, r.player, r.count, inr(r.total)]}
      />
    </div>
  );
}
