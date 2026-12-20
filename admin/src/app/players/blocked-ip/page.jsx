'use client';

/**
 * Blocked IP — reference screen `/blocked-ip`.
 *
 * The reference puts the submit form and the list on a single page, so this
 * one does too: the form writes, then the table below reloads.
 */

import { useState } from 'react';
import { Ban, Loader2, Pencil, Save, ShieldCheck, ShieldPlus, Trash2, X } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  Button,
  Card,
  Field,
  Input,
  Select,
  StatusBadge,
  confirmDialog,
  toast,
  fmtDate,
} from '@/components/admin/AdminShell';
import { ResultTable, useBackofficeData, col } from '@/components/admin/Backoffice';

const EMPTY = { ip_address: '', status: 'block', comments: '' };

export default function BlockedIpPage() {
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);

  const { data, loading, error, reload } = useBackofficeData(
    '/api/v1/admin/bo/blocked-ips',
    {},
    { page, pageSize: 25 },
  );

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const reset = () => {
    setForm(EMPTY);
    setEditingId(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingId) {
        await adminApi(`/api/v1/admin/bo/blocked-ips/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: form.status, comments: form.comments }),
        });
        toast.success('Rule updated');
      } else {
        await adminApi('/api/v1/admin/bo/blocked-ips/create', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        toast.success('IP rule saved');
      }
      reset();
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (row) => {
    setEditingId(row.id);
    setForm({
      ip_address: row.ip_address,
      status: row.status,
      comments: row.comments ?? '',
    });
  };

  const remove = async (row) => {
    const ok = await confirmDialog({
      title: 'Remove this rule?',
      text: `${row.ip_address} will no longer be ${row.status}ed.`,
      confirmText: 'Remove',
    });
    if (!ok) return;
    try {
      await adminApi(`/api/v1/admin/bo/blocked-ips/${row.id}`, { method: 'DELETE' });
      toast.success('Rule removed');
      if (editingId === row.id) reset();
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const columns = [
    col.text('ip_address', 'Ip Address'),
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge status={r.status === 'block' ? 'blocked' : 'active'} />,
    },
    col.text('comments', 'Comments'),
    { key: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
    { key: 'updated_at', label: 'Updated', render: (r) => fmtDate(r.updated_at) },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => edit(r)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(r)}>
            Remove
          </Button>
        </div>
      ),
    },
  ];

  return (
    <AdminShell
      title="Blocked IP"
      subtitle="Block or allow individual addresses, and review existing rules."
    >
      <div className="space-y-5">
        <Card className="p-3.5 sm:p-5">
          <div className="mb-3 flex items-center gap-2.5 sm:mb-4">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
              <ShieldPlus className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-sm font-bold text-white">
                {editingId ? 'Edit IP rule' : 'Add IP rule'}
              </h2>
              <p className="text-xs text-slate-500">
                {editingId ? 'Change the decision or note for this address.' : 'Block or allow a single address.'}
              </p>
            </div>
          </div>
          <form onSubmit={submit}>
            {/* One row on wide screens: address, status, note, then the action
                at the same height as the fields. Stacks on phones. */}
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-[minmax(0,1fr)_11rem_minmax(0,1.4fr)_auto] xl:items-end">
              <Field label="IP address" required>
                <Input
                  placeholder="e.g. 192.168.1.153"
                  value={form.ip_address}
                  onChange={set('ip_address')}
                  // An existing rule is keyed by its address, so editing one
                  // changes the decision, never the address itself.
                  disabled={!!editingId}
                  required
                  className="font-mono"
                />
              </Field>
              <Field label="Status" required>
                <Select value={form.status} onChange={set('status')} required>
                  <option value="block">Block</option>
                  <option value="allow">Allow</option>
                </Select>
              </Field>
              <Field label="Comments" className="sm:col-span-2 xl:col-span-1">
                <Input
                  placeholder="Why is this address being blocked?"
                  value={form.comments}
                  onChange={set('comments')}
                />
              </Field>
              <div className="flex gap-2 sm:col-span-2 xl:col-span-1">
                {editingId && (
                  <button
                    type="button"
                    onClick={reset}
                    className="inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white xl:flex-none"
                  >
                    <X className="h-4 w-4" /> Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className={`inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-60 xl:flex-none ${
                    form.status === 'allow'
                      ? 'border-emerald-500 bg-emerald-600 hover:bg-emerald-500'
                      : 'border-indigo-500 bg-indigo-600 hover:bg-indigo-500'
                  }`}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : editingId ? (
                    <Save className="h-4 w-4" />
                  ) : form.status === 'allow' ? (
                    <ShieldCheck className="h-4 w-4" />
                  ) : (
                    <Ban className="h-4 w-4" />
                  )}
                  {editingId ? 'Update rule' : form.status === 'allow' ? 'Allow IP' : 'Block IP'}
                </button>
              </div>
            </div>
          </form>
        </Card>

        <ResultTable
          title="Blocked IP List"
          columns={columns}
          rows={data?.rows}
          loading={loading}
          error={error}
          onRetry={reload}
          total={data?.total ?? 0}
          page={page}
          pageSize={25}
          onPageChange={setPage}
          mobileCard={(r) => (
            <>
              <div className="flex items-center justify-between gap-3">
                <p className="truncate font-mono text-sm font-semibold text-white">{r.ip_address}</p>
                <StatusBadge status={r.status === 'block' ? 'blocked' : 'active'} />
              </div>
              {r.comments && <p className="mt-1 line-clamp-2 text-xs text-slate-400">{r.comments}</p>}
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] text-slate-500">
                  Updated {fmtDate(r.updated_at || r.created_at)}
                </p>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      edit(r);
                      // The form sits above the list; bring it into view.
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    aria-label={`Edit ${r.ip_address}`}
                    className="grid h-8 w-8 place-items-center rounded-lg border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(r)}
                    aria-label={`Remove ${r.ip_address}`}
                    className="grid h-8 w-8 place-items-center rounded-lg border border-rose-500/40 text-rose-300 transition hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
          emptyHint="Addresses you block will be listed here."
        />
      </div>
    </AdminShell>
  );
}
