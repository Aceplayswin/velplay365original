'use client';

// Setting a game round's result by hand — shared by the bet-history drill-down
// and the player profile's sports bet history.
//
// The amount is the round's net result, the figure the Result column shows:
// the profit on a win, the loss on a loss (at most the stake). The API moves
// the player's wallet by the difference from what the round has already paid.
// The preview works in paise so it matches the server's decimal arithmetic.

import { useEffect, useState } from 'react';
import { AlertTriangle, Clock, Pencil, TrendingDown, TrendingUp } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import { canDo } from '@/components/admin/access';
import { Button, Field, Input, Modal, toast, inr, fmtDate } from '@/components/admin/AdminShell';

/** Whether the signed-in role may set round results (Bet history → Edit round
 *  results). Lenient while loading or on failure — the API checks the grant on
 *  every save. */
export function useCanEditRoundResults() {
  const [access, setAccess] = useState(null);
  useEffect(() => {
    let active = true;
    adminApi('/api/v1/admin/access/me')
      .then((res) => active && setAccess(res))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return canDo(access, 'bet_history', 'edit_result');
}

/** The pencil beside a round's result. */
export function EditResultButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Edit result"
      aria-label="Edit result"
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-500 transition hover:bg-indigo-500/10 hover:text-indigo-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
    >
      <Pencil className="h-3.5 w-3.5" />
    </button>
  );
}

const RESULT_CHOICES = [
  {
    value: 'pending',
    label: 'Pending',
    icon: Clock,
    active: 'border-amber-500/50 bg-amber-500/15 text-amber-400',
  },
  {
    value: 'won',
    label: 'Won',
    icon: TrendingUp,
    active: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400',
  },
  {
    value: 'lost',
    label: 'Lost',
    icon: TrendingDown,
    active: 'border-rose-500/50 bg-rose-500/15 text-rose-400',
  },
];

const AMOUNT_RE = /^(\d+(\.\d{0,2})?|\.\d{1,2})$/;
const toPaise = (n) => Math.round(Number(n || 0) * 100);
const money = (paise) => (paise < 0 ? `−${inr(-paise / 100)}` : inr(paise / 100));
const toneFor = (paise) =>
  paise > 0 ? 'text-emerald-400' : paise < 0 ? 'text-rose-400' : 'text-slate-300';

function resultLabel(round) {
  if (round.result === 'pending') return 'Pending';
  return round.profit_loss >= 0
    ? `Won +${inr(round.profit_loss)}`
    : `Lost −${inr(Math.abs(round.profit_loss))}`;
}

// Starting amount for a result: the round's own figure when it already has
// that result, the whole stake for a fresh loss.
function initialAmount(round, result) {
  if (result === 'pending') return '';
  if (result === round.result) return String(Math.abs(round.profit_loss));
  return result === 'lost' ? String(round.bet_amount) : '';
}

function PreviewRow({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-200">{children}</dd>
    </div>
  );
}

/**
 * `round` is a game round as the API serializes it (bet history's shape).
 * `player` carries `username`, `wallet_balance` (playable) and `main_balance`
 * for the balance preview. `onSaved` receives the API response.
 *
 * Mount it only while editing (with a `key` per round): its form state is
 * seeded from `round` when it mounts.
 */
export function RoundResultModal({ round, player, onClose, onSaved }) {
  const [result, setResult] = useState(round.result);
  const [amount, setAmount] = useState(() => initialAmount(round, round.result));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const stake = toPaise(round.bet_amount);
  const paid = toPaise(round.win_amount);
  const text = amount.trim().replace(/,/g, '');
  const value = result === 'pending' ? 0 : AMOUNT_RE.test(text) ? toPaise(text) : null;

  let error = null;
  if (value == null) {
    error = text ? 'Enter an amount with up to 2 decimal places' : null;
  } else if (result === 'lost' && value <= 0) {
    error = 'A loss must be more than ₹0';
  } else if (result === 'lost' && value > stake) {
    error = `A loss can't be more than the ${money(stake)} stake`;
  }
  const ready = value != null && !error;
  // What the round pays back in total under the chosen result; the wallet
  // moves by the difference from what it has paid so far.
  const payout = result === 'won' ? stake + value : result === 'lost' ? stake - value : 0;
  const change = ready ? payout - paid : 0;
  const unchanged =
    ready && (result === 'pending') === (round.settle_status === 'pending') && payout === paid;

  const balance = player?.wallet_balance != null ? toPaise(player.wallet_balance) : null;
  const main = player?.main_balance != null ? toPaise(player.main_balance) : null;
  const overdrawn = ready && main != null && main + change < 0;

  const choose = (next) => {
    if (next === result) return;
    setResult(next);
    setAmount(initialAmount(round, next));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!ready || unchanged || busy) return;
    setBusy(true);
    try {
      const res = await adminApi(`/api/v1/admin/bet-history/rounds/${round.id}/result`, {
        method: 'POST',
        body: JSON.stringify({
          result,
          amount: result === 'pending' ? null : text,
          notes: notes.trim(),
          // The round as shown here, so a result the provider sent while the
          // dialog was open is refused rather than overwritten blind.
          expected_status: round.settle_status,
          expected_win_amount: round.win_amount,
        }),
      });
      const moved = toPaise(res.applied?.wallet_change);
      toast.success(
        moved > 0
          ? `Result saved · ${money(moved)} credited`
          : moved < 0
            ? `Result saved · ${money(-moved)} deducted`
            : 'Result saved',
      );
      onSaved(res);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit result"
      subtitle={`${round.game_name || 'Round'} · ${round.game_round || round.serial_number}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            form="round-result-form"
            type="submit"
            variant={change > 0 ? 'success' : change < 0 ? 'danger' : 'primary'}
            busy={busy}
            disabled={!ready || unchanged}
          >
            {busy
              ? 'Saving…'
              : change > 0
                ? `Credit ${money(change)}`
                : change < 0
                  ? `Deduct ${money(-change)}`
                  : 'Save result'}
          </Button>
        </>
      }
    >
      <form id="round-result-form" onSubmit={submit} className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-3 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Player</dt>
            <dd className="mt-0.5 truncate text-slate-200">{player?.username || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Stake</dt>
            <dd className="mt-0.5 font-semibold text-white">{money(stake)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Placed</dt>
            <dd className="mt-0.5 text-slate-300">{fmtDate(round.created_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Currently</dt>
            <dd
              className={`mt-0.5 font-semibold ${
                round.result === 'pending'
                  ? 'text-amber-400'
                  : round.profit_loss >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {resultLabel(round)}
            </dd>
          </div>
        </dl>

        {/* Not a <Field>: a label around buttons forwards clicks on its text
            to the first button. */}
        <div role="group" aria-label="Result">
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
            Result
          </span>
          <div className="grid grid-cols-3 gap-2">
            {RESULT_CHOICES.map(({ value: choice, label, icon: Icon, active }) => (
              <button
                key={choice}
                type="button"
                onClick={() => choose(choice)}
                aria-pressed={result === choice}
                className={`flex items-center justify-center gap-2 rounded-lg border px-2 py-2.5 text-sm font-semibold transition ${
                  result === choice
                    ? active
                    : 'border-slate-700 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                }`}
              >
                <Icon className="hidden h-4 w-4 sm:block" /> {label}
              </button>
            ))}
          </div>
        </div>

        {result !== 'pending' && (
          <Field
            label={result === 'won' ? 'Amount won' : 'Amount lost'}
            hint={
              error ? (
                <span className="text-rose-400">{error}</span>
              ) : result === 'won' ? (
                `Profit on top of the ${money(stake)} stake. Enter 0 to refund the stake.`
              ) : (
                `Up to the ${money(stake)} stake, which left the wallet when the bet was placed.`
              )
            }
          >
            <div className="relative">
              <span
                className={`absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold ${
                  result === 'won' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {result === 'won' ? '+' : '−'}
              </span>
              <Input
                inputMode="decimal"
                placeholder={result === 'won' ? 'e.g. 200' : `e.g. ${round.bet_amount}`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="pl-7"
                autoFocus
              />
            </div>
          </Field>
        )}

        {ready && !unchanged && (
          <dl className="divide-y divide-slate-800 rounded-lg border border-slate-800 text-sm">
            <PreviewRow label="Payout on this bet">{money(payout)}</PreviewRow>
            <PreviewRow label="Paid so far">{money(paid)}</PreviewRow>
            <PreviewRow label="Wallet change">
              <span className={toneFor(change)}>
                {change === 0 ? 'No change' : `${change > 0 ? '+' : ''}${money(change)}`}
              </span>
            </PreviewRow>
            {balance != null && change !== 0 && (
              <PreviewRow label="Player balance">
                {money(balance)} → <span className={toneFor(change)}>{money(balance + change)}</span>
              </PreviewRow>
            )}
          </dl>
        )}

        {overdrawn && (
          <p className="flex gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            This takes the player&apos;s real balance below zero, to {money(main + change)}.
          </p>
        )}

        {round.result === 'pending' && result !== 'pending' && (
          <p className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            If the provider later sends its own result for this bet, it is applied as well.
            Settle by hand only when it won&apos;t.
          </p>
        )}

        <Field label="Reason (optional)" hint="Saved on the wallet transaction with your name.">
          <Input
            placeholder="e.g. Result confirmed with the provider"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={200}
          />
        </Field>
      </form>
    </Modal>
  );
}
