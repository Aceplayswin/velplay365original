'use client';

// Theme5 Withdraw — shared wallet endpoints, light portal style.
//
// Bank transfers go to a saved account: the player saves an account once
// (/api/v1/wallet/bank-accounts), then picks it, edits it or adds another
// here, and the request names it by id (bankAccountId). UPI and crypto
// details are still typed in for each request.

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/services/api';
import { T5Card, t5Input, t5Select, t5BtnPrimary, t5BtnOutline, T5FormPage } from '../components/ui';

// Kept in step with services.UPI_DAILY_WITHDRAWAL_LIMIT — the API enforces it
// (across all of today's UPI requests); this only warns before submitting.
const UPI_DAILY_LIMIT = 5000;

// Typed-in payout details for the methods without saved accounts. Kept in step
// with services.WITHDRAWAL_DESTINATION_FIELDS on the API side.
const REQUIRED_FIELDS = {
  upi: ['upiId'],
  crypto: ['network', 'walletAddress'],
};

const ACCOUNTS_URL = '/api/v1/wallet/bank-accounts';
const EMPTY_ACCOUNT = { accountName: '', accountNumber: '', ifsc: '', bankName: '' };

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold text-[#0f1b33]">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[0.7rem] text-[#94a3b8]">{hint}</span>}
    </label>
  );
}

function Notice({ tone = 'rose', children }) {
  const tones = {
    rose: 'border-rose-200 bg-rose-50 text-rose-700',
    sky: 'border-sky-200 bg-sky-50 text-sky-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-700',
  };
  return (
    <p className={`rounded-lg border px-3 py-2 text-xs font-semibold ${tones[tone]}`}>{children}</p>
  );
}

// One saved account in the "Pay to" list. The whole card selects it; Edit and
// Remove sit beside it.
function BankAccountOption({ account, selected, removing, onSelect, onEdit, onRemove }) {
  return (
    <div
      className={`flex items-center gap-3 rounded-lg border p-3 transition ${
        selected ? 'border-[#1d4ed8] bg-[#eff4ff]' : 'border-black/10 bg-white hover:border-[#1d4ed8]/40'
      }`}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <input
          type="radio"
          name="bank-account"
          checked={selected}
          onChange={onSelect}
          className="h-4 w-4 shrink-0 accent-[#1d4ed8]"
        />
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-[#0f1b33]">
            {account.bankName} <span className="font-semibold text-[#64748b]">{account.maskedAccountNumber}</span>
          </span>
          <span className="block truncate text-xs text-[#64748b]">
            {account.accountName} · {account.ifsc}
          </span>
        </span>
      </label>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onEdit}
          className="rounded-md px-2 py-1 text-xs font-bold text-[#1d4ed8] transition hover:bg-white"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={onRemove}
          disabled={removing}
          className="rounded-md px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-white disabled:opacity-50"
        >
          {removing ? 'Removing…' : 'Remove'}
        </button>
      </div>
    </div>
  );
}

function BankAccountForm({ title, value, onChange, onSave, onCancel, saving, error }) {
  const set = (key, transform = (v) => v) => (e) =>
    onChange({ ...value, [key]: transform(e.target.value) });
  const complete = Object.values(value).every((v) => v.trim() !== '');

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete && !saving) onSave();
      }}
    >
      <p className="text-sm font-black uppercase tracking-wide text-[#0f1b33]">{title}</p>
      {error && <Notice>{error}</Notice>}
      <Field label="Account holder name">
        <input
          className={t5Input}
          value={value.accountName}
          onChange={set('accountName')}
          placeholder="As printed on the bank account"
        />
      </Field>
      <Field label="Account number">
        <input
          className={t5Input}
          value={value.accountNumber}
          onChange={set('accountNumber')}
          inputMode="numeric"
          placeholder="Digits only"
          autoComplete="off"
        />
      </Field>
      <Field label="IFSC code" hint="11 characters, printed on your cheque book or passbook">
        <input
          className={`${t5Input} uppercase`}
          value={value.ifsc}
          onChange={set('ifsc', (v) => v.toUpperCase())}
          placeholder="HDFC0001234"
          maxLength={11}
          autoComplete="off"
        />
      </Field>
      <Field label="Bank Name">
        <input
          className={t5Input}
          value={value.bankName}
          onChange={set('bankName')}
          placeholder="e.g. HDFC Bank"
          autoComplete="off"
        />
      </Field>
      <div className="flex gap-3 pt-1">
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${t5BtnOutline} flex-1`}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={saving || !complete} className={`${t5BtnPrimary} flex-1`}>
          {saving ? 'Saving…' : 'Save Account'}
        </button>
      </div>
    </form>
  );
}

export default function Theme5Withdraw() {
  const [wallet, setWallet] = useState(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [destination, setDestination] = useState({});
  const [loading, setLoading] = useState(false);

  // Saved bank accounts. `accounts` is null until the first load.
  const [accounts, setAccounts] = useState(null);
  const [maxAccounts, setMaxAccounts] = useState(5);
  const [accountsError, setAccountsError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  // The account form: null when closed, { id: null } to add, { id } to edit.
  const [editing, setEditing] = useState(null);
  const [accountForm, setAccountForm] = useState(EMPTY_ACCOUNT);
  const [accountError, setAccountError] = useState(null);
  const [savingAccount, setSavingAccount] = useState(false);
  const [removingId, setRemovingId] = useState(null);

  // Only the active method's fields are sent — switching method clears the old
  // ones so a stale UPI id can't ride along with a crypto request.
  const setField = (key) => (e) =>
    setDestination((prev) => ({ ...prev, [key]: e.target.value }));

  const loadWallet = () => api('/api/v1/wallet').then(setWallet).catch(() => {});

  // Keeps the current pick if it still exists (or `preferId`, after a save),
  // otherwise falls back to the first account — the most recently used one.
  const loadAccounts = useCallback(async (preferId) => {
    try {
      const res = await api(ACCOUNTS_URL);
      const list = res.accounts ?? [];
      setAccounts(list);
      if (res.max) setMaxAccounts(res.max);
      setAccountsError(null);
      setSelectedId((current) => {
        const wanted = preferId ?? current;
        return list.some((a) => a.id === wanted) ? wanted : (list[0]?.id ?? null);
      });
    } catch (e) {
      setAccountsError(e instanceof Error ? e.message : 'Could not load your bank accounts');
    }
  }, []);

  useEffect(() => {
    loadWallet();
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const numAmount = parseFloat(amount) || 0;
  // Only real money is withdrawable — `available` excludes the bonus balance,
  // which has to clear its wagering requirement first.
  const withdrawable = wallet ? (wallet.withdrawable ?? wallet.available) : 0;
  // One request at a time: the API refuses a new one until the admin approves
  // or rejects the open request, so the form stays locked until then.
  const hasPending = Boolean(wallet?.hasPendingWithdrawal);
  const overUpiLimit = method === 'upi' && numAmount > UPI_DAILY_LIMIT;
  const isBank = method === 'bank_transfer';

  // With nothing saved yet the form is simply open: there is nothing to pick.
  const accountFormOpen = editing !== null || accounts?.length === 0;
  const canAddAccount = (accounts?.length ?? 0) < maxAccounts;

  // Mirrors services.WITHDRAWAL_DESTINATION_FIELDS: the server validates these
  // too, this just stops the player submitting a request it would reject.
  const destinationReady = isBank
    ? selectedId !== null && !accountFormOpen
    : REQUIRED_FIELDS[method].every((key) => (destination[key] ?? '').trim() !== '');

  const startAddAccount = () => {
    setAccountForm(EMPTY_ACCOUNT);
    setAccountError(null);
    setEditing({ id: null });
  };

  const startEditAccount = (account) => {
    setAccountForm({
      accountName: account.accountName,
      accountNumber: account.accountNumber,
      ifsc: account.ifsc,
      bankName: account.bankName,
    });
    setAccountError(null);
    setEditing({ id: account.id });
  };

  const closeAccountForm = () => {
    setEditing(null);
    setAccountForm(EMPTY_ACCOUNT);
    setAccountError(null);
  };

  const saveAccount = async () => {
    const id = editing?.id ?? null;
    setSavingAccount(true);
    setAccountError(null);
    try {
      const saved = await api(id ? `${ACCOUNTS_URL}/${id}` : ACCOUNTS_URL, {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify(accountForm),
      });
      // The account just saved becomes the one the withdrawal goes to.
      await loadAccounts(saved.id);
      closeAccountForm();
    } catch (e) {
      setAccountError(e instanceof Error ? e.message : 'Could not save the bank account');
    } finally {
      setSavingAccount(false);
    }
  };

  const removeAccount = async (account) => {
    if (!window.confirm(`Remove ${account.bankName} ${account.maskedAccountNumber} from your saved accounts?`)) {
      return;
    }
    setRemovingId(account.id);
    try {
      await api(`${ACCOUNTS_URL}/${account.id}`, { method: 'DELETE' });
      await loadAccounts();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not remove the bank account');
    } finally {
      setRemovingId(null);
    }
  };

  const submit = async () => {
    setLoading(true);
    try {
      await api('/api/v1/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({
          amount: numAmount,
          paymentMethod: method,
          ...(isBank ? { bankAccountId: selectedId } : { destination }),
        }),
      });
      alert('Withdrawal request submitted — pending approval. The amount is held until our team approves or rejects it.');
      setAmount('');
      // The account just used moves to the top of the list.
      if (isBank) loadAccounts();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Withdrawal failed');
    } finally {
      setLoading(false);
      // Picks up the new hold and pending flag (or one placed from another tab).
      loadWallet();
    }
  };

  return (
    <T5FormPage
      title="Withdraw"
      subtitle={wallet ? `Withdrawable: ₹${withdrawable.toLocaleString('en-IN')}` : undefined}
      tabs={[
        { label: 'Deposit', href: '/deposit' },
        { label: 'Withdrawals', href: '/withdraw', active: true },
      ]}
    >
      <T5Card className="mt-4 p-6">
        {hasPending ? (
          <div className="mb-4">
            <Notice tone="sky">
              You have a withdrawal request awaiting approval. You can place a new
              request once it has been approved or rejected.
            </Notice>
          </div>
        ) : null}
        {wallet?.bonus > 0 ? (
          <div className="mb-4">
            <Notice tone="amber">
              Your ₹{Number(wallet.bonus).toLocaleString('en-IN')} bonus balance can be
              played with but not withdrawn. It becomes withdrawable once it meets its
              wagering requirement.
            </Notice>
          </div>
        ) : null}
        <input
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Amount"
          className={`${t5Input} text-2xl`}
        />
      </T5Card>

      <select
        value={method}
        onChange={(e) => {
          setMethod(e.target.value);
          setDestination({});
        }}
        className={`${t5Select} mt-4`}
      >
        <option value="bank_transfer">Bank Transfer</option>
        <option value="upi">UPI</option>
        <option value="crypto">Cryptocurrency</option>
      </select>

      <T5Card className="mt-4 space-y-3 p-5">
        {overUpiLimit && (
          <Notice>
            Only ₹{UPI_DAILY_LIMIT.toLocaleString('en-IN')} is allowed per day on UPI
            withdrawals. Enter a smaller amount or choose Bank Transfer.
          </Notice>
        )}
        {method === 'upi' && (
          <Field label="UPI ID" hint="For example name@okaxis">
            <input
              className={t5Input}
              value={destination.upiId ?? ''}
              onChange={setField('upiId')}
              placeholder="name@bank"
              autoComplete="off"
            />
          </Field>
        )}

        {isBank && accountsError && (
          <div className="space-y-2">
            <Notice>{accountsError}</Notice>
            <button type="button" onClick={() => loadAccounts()} className={`${t5BtnOutline} w-full`}>
              Try Again
            </button>
          </div>
        )}

        {isBank && !accountsError && accounts === null && (
          <p className="py-2 text-sm text-[#64748b]">Loading your saved bank accounts…</p>
        )}

        {isBank && !accountsError && accounts !== null && accountFormOpen && (
          <BankAccountForm
            title={editing?.id ? 'Edit bank account' : 'Add bank account'}
            value={accountForm}
            onChange={setAccountForm}
            onSave={saveAccount}
            // With nothing saved there is no list to go back to.
            onCancel={accounts.length > 0 ? closeAccountForm : undefined}
            saving={savingAccount}
            error={accountError}
          />
        )}

        {isBank && !accountsError && accounts !== null && !accountFormOpen && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0f1b33]">Pay to</span>
              {canAddAccount ? (
                <button
                  type="button"
                  onClick={startAddAccount}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-black uppercase tracking-wide text-[#1d4ed8] transition hover:bg-[#eff4ff]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add New Account
                </button>
              ) : (
                <span className="text-[0.7rem] text-[#94a3b8]">
                  Up to {maxAccounts} saved accounts — remove one to add another
                </span>
              )}
            </div>
            <div className="space-y-2" role="radiogroup" aria-label="Bank account">
              {accounts.map((account) => (
                <BankAccountOption
                  key={account.id}
                  account={account}
                  selected={account.id === selectedId}
                  removing={removingId === account.id}
                  onSelect={() => setSelectedId(account.id)}
                  onEdit={() => startEditAccount(account)}
                  onRemove={() => removeAccount(account)}
                />
              ))}
            </div>
          </>
        )}

        {method === 'crypto' && (
          <>
            <Field label="Network">
              <select
                className={t5Select}
                value={destination.network ?? ''}
                onChange={setField('network')}
              >
                <option value="">Select network</option>
                <option value="TRC20">USDT — TRC20</option>
                <option value="ERC20">USDT — ERC20</option>
                <option value="BEP20">USDT — BEP20</option>
              </select>
            </Field>
            <Field label="Wallet address" hint="Paid out to this address exactly as entered.">
              <input
                className={t5Input}
                value={destination.walletAddress ?? ''}
                onChange={setField('walletAddress')}
                placeholder="Destination wallet address"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </>
        )}
      </T5Card>

      <button
        type="button"
        onClick={submit}
        disabled={loading || hasPending || numAmount < 500 || overUpiLimit || !destinationReady}
        className={`${t5BtnPrimary} mt-4 w-full`}
      >
        {hasPending ? 'Withdrawal Pending Approval' : 'Request Withdrawal'}
      </button>
    </T5FormPage>
  );
}
