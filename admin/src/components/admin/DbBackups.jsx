'use client';

// System ▸ Backups — data-only backups of the live database.
//
// The API keeps the backups on the server (api/core/db_backups.py). Cron checks
// every 15 minutes and backs up when the schedule set here is due, then deletes
// backups older than the retention period (the newest one always stays).
// "Back up now" and "Restore" run in the background; this panel polls while one
// is running. A restore first backs up the current data, so it can be undone by
// restoring that "Before restore" backup. "Upload backup" brings back a file
// downloaded earlier (for example onto a new server); it is listed as
// "Uploaded" and restored like any other.

import { useEffect, useMemo, useRef, useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertTriangle,
  CalendarClock,
  DatabaseBackup,
  Download,
  HardDrive,
  Info,
  Loader2,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { adminApi, adminDownload, adminUploadFile } from '@/services/adminApi';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Select,
  confirmDialog,
  fmtDateTime,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { SummaryStrip, StatusChips, MiniGrid } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';

const API = '/api/v1/admin/backups';
const POLL_MS = 3000;

const KIND = {
  scheduled: { text: 'Scheduled', tone: 'bg-indigo-500/10 text-indigo-300 ring-indigo-500/30' },
  manual: { text: 'Manual', tone: 'bg-sky-500/10 text-sky-300 ring-sky-500/30' },
  'pre-restore': { text: 'Before restore', tone: 'bg-amber-500/10 text-amber-300 ring-amber-500/30' },
  uploaded: { text: 'Uploaded', tone: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30' },
};

// How long a just-uploaded backup stays highlighted in the list.
const HIGHLIGHT_MS = 10000;

const ACTION = { create: 'Backing up', scheduled: 'Scheduled backup', restore: 'Restoring', unknown: 'Working' };

function bytes(n) {
  if (n == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function ago(iso) {
  if (!iso) return 'never';
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  const future = seconds < 0;
  const s = Math.abs(seconds);
  let text;
  if (s < 60) text = future ? 'in under a minute' : 'just now';
  else if (s < 3600) text = `${Math.round(s / 60)} min`;
  else if (s < 172800) text = `${Math.round(s / 3600)} h`;
  else text = `${Math.round(s / 86400)} days`;
  if (s < 60) return text;
  return future ? `in ${text}` : `${text} ago`;
}

function Row({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="min-w-0 text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-right text-slate-200">{children}</span>
    </div>
  );
}

function KindBadge({ kind }) {
  const k = KIND[kind] ?? KIND.manual;
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${k.tone}`}>
      {k.text}
    </span>
  );
}

// Cron checks every 15 minutes, so a due backup starts within that window.
// Well past it, the check is probably not running at all.
const CRON_GRACE_MS = 20 * 60 * 1000;

function pad(n) {
  return String(n).padStart(2, '0');
}

function clock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hms = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days ? `${days}d ${hms}` : hms;
}

/** Live countdown to the next scheduled backup, ticking every second. */
function NextBackupCountdown({ dueAt, enabled, running, onDue }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = dueAt ? new Date(dueAt).getTime() - now : null;
  const due = left != null && left <= 0;

  // Once due, look again every 30 s so the new backup (and the next due time)
  // shows up without a manual refresh.
  useEffect(() => {
    if (!due || running) return undefined;
    const timer = setInterval(onDue, 30000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, running]);

  let value;
  let hint;
  let tone = 'text-white';
  if (!enabled) {
    value = 'Off';
    hint = 'Automatic backups are turned off';
    tone = 'text-slate-500';
  } else if (running) {
    value = 'Running';
    hint = 'A backup or restore is in progress';
    tone = 'text-indigo-300';
  } else if (!due) {
    value = clock(left);
    hint = `at ${fmtDateTime(dueAt)}`;
  } else if (-left < CRON_GRACE_MS) {
    value = 'Due now';
    hint = 'Starts at the next check (every 15 min)';
    tone = 'text-emerald-300';
  } else {
    value = 'Overdue';
    hint = `by ${clock(-left)}. Check that the backup cron job is installed (deploy adds it).`;
    tone = 'text-amber-300';
  }

  return (
    <div className="w-full rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 sm:w-auto sm:border-0 sm:bg-transparent sm:p-0 sm:text-right">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Next backup in</p>
      <p className={`font-mono text-2xl font-bold tabular-nums leading-tight ${tone}`}>{value}</p>
      <p className="break-words text-[11px] text-slate-500 sm:max-w-[16rem]">{hint}</p>
    </div>
  );
}

function RunningBanner({ current }) {
  const label = ACTION[current.action] ?? ACTION.unknown;
  let detail = current.status === 'requested' ? 'Starting…' : 'Working…';
  if (current.phase === 'safety-backup') detail = 'Backing up the current data first';
  if (current.phase === 'restoring') detail = 'Replacing data:';
  if (current.table) {
    const step = current.total ? ` (${(current.done ?? 0) + 1} of ${current.total})` : '';
    detail += `${current.phase === 'safety-backup' ? ':' : ''} ${current.table}${step}`;
  }
  return (
    <div className="flex items-center gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 text-sm text-indigo-100">
      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-400" />
      <div className="min-w-0">
        <p className="font-semibold text-white">
          {label}
          {current.backupId ? <span className="ml-2 font-mono text-xs text-indigo-300">{current.backupId}</span> : null}
        </p>
        <p className="truncate text-xs text-indigo-200/80">{detail}</p>
      </div>
    </div>
  );
}

// The finishedAt of the last result this browser has announced, so a backup
// that finished while the page was closed is announced once, not on every visit.
const SEEN_RESULT_KEY = 'admin_backup_result_seen';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Announce how the last backup or restore ended, bottom right. */
function showResultToast(result) {
  const label = { create: 'Backup', scheduled: 'Scheduled backup', restore: 'Restore' }[result.action] ?? 'Backup';
  const lines = [`${escapeHtml(result.message)}`, escapeHtml(fmtDateTime(result.finishedAt))];
  if (result.ok && result.action === 'restore' && result.safetyBackup) {
    lines.push(`To undo, restore <span style="font-family:monospace">${escapeHtml(result.safetyBackup)}</span>.`);
  }
  Swal.fire({
    toast: true,
    position: 'bottom-end',
    icon: result.ok ? 'success' : 'error',
    title: `${label} ${result.ok ? 'finished' : 'failed'}`,
    html: `<div style="font-size:12px;line-height:1.5;text-align:left">${lines.join('<br/>')}</div>`,
    showConfirmButton: false,
    showCloseButton: true,
    timer: result.ok ? 6000 : 12000,
    timerProgressBar: true,
    didOpen: (el) => {
      el.addEventListener('mouseenter', Swal.stopTimer);
      el.addEventListener('mouseleave', Swal.resumeTimer);
    },
  });
}

function ScheduleCard({ data, canEdit, onSaved }) {
  const [form, setForm] = useState(data.config);
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(data.config), [data.config]);

  const dirty =
    form.enabled !== data.config.enabled ||
    Number(form.intervalHours) !== data.config.intervalHours ||
    Number(form.retentionDays) !== data.config.retentionDays;

  const save = async () => {
    const retention = Number(form.retentionDays);
    if (!Number.isInteger(retention) || retention < 1 || retention > data.maxRetentionDays) {
      toast.error(`Keep backups for 1 to ${data.maxRetentionDays} days`);
      return;
    }
    setSaving(true);
    try {
      await adminApi(`${API}/settings`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: form.enabled,
          intervalHours: Number(form.intervalHours),
          retentionDays: retention,
        }),
      });
      toast.success('Backup schedule saved');
      onSaved();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="flex h-full flex-col p-4 sm:p-5">
      <p className="flex items-center gap-2 border-b border-slate-800 pb-3 font-display text-sm font-bold text-white">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
          <CalendarClock className="h-4 w-4" />
        </span>
        Schedule
      </p>
      {canEdit ? (
        <div className="mt-4 flex flex-1 flex-col gap-4">
          <ToggleRow
            checked={form.enabled}
            onChange={(enabled) => setForm((f) => ({ ...f, enabled }))}
            label={form.enabled ? 'Automatic backups on' : 'Automatic backups off'}
          />
          <Field label="Back up every">
            <Select
              value={form.intervalHours}
              disabled={!form.enabled}
              onChange={(e) => setForm((f) => ({ ...f, intervalHours: Number(e.target.value) }))}
            >
              {data.intervalChoices.map((h) => (
                <option key={h} value={h}>
                  {h === 24 ? '24 hours (daily)' : `${h} hour${h === 1 ? '' : 's'}`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Keep backups for (days)">
            <Input
              type="number"
              min={1}
              max={data.maxRetentionDays}
              value={form.retentionDays}
              onChange={(e) => setForm((f) => ({ ...f, retentionDays: e.target.value }))}
            />
          </Field>
          <div className="mt-auto pt-1">
            <Button icon={Save} busy={saving} disabled={!dirty} onClick={save} className="w-full justify-center">
              Save schedule
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 divide-y divide-slate-800">
          <Row label="Automatic backups">{data.config.enabled ? 'On' : 'Off'}</Row>
          <Row label="Every">{data.config.intervalHours} h</Row>
          <Row label="Kept for">{data.config.retentionDays} days</Row>
        </div>
      )}
    </Card>
  );
}

async function restoreFlow(backup, reload) {
  let check;
  try {
    check = await adminApi(`${API}/${encodeURIComponent(backup.id)}/check`);
  } catch (e) {
    toast.error(e.message);
    return;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const list = (items, tone) =>
    items.length
      ? `<ul style="text-align:left;margin:8px 0 0;padding-left:18px;font-size:12px;color:${tone}">${items
        .map((i) => `<li>${esc(i)}</li>`)
        .join('')}</ul>`
      : '';

  if (!check.ok) {
    await Swal.fire({
      title: 'This backup cannot be restored',
      html:
        'The tables have changed since it was made, so its data no longer fits:' +
        list(check.problems, '#fda4af'),
      icon: 'error',
      confirmButtonColor: '#6366F1',
    });
    return;
  }

  const when = fmtDateTime(backup.createdAt);
  const res = await Swal.fire({
    title: 'Restore this backup?',
    html:
      `<div style="text-align:left;font-size:13px;line-height:1.5">` +
      `<p>All data in the live database is replaced with the data from <b>${esc(when)}</b> ` +
      `(${backup.totalRows.toLocaleString('en-IN')} rows). Everything recorded after that — deposits, ` +
      `withdrawals, bets, new players, settings changes — is lost.</p>` +
      `<p style="margin-top:8px">The current data is backed up first, so you can undo this by restoring that ` +
      `"Before restore" backup. The restore is all-or-nothing: if anything fails, nothing changes.</p>` +
      `<p style="margin-top:8px">You will probably be signed out afterwards. Sign in again with the password ` +
      `that was valid at the time of the backup.</p>` +
      list(check.warnings, '#fcd34d') +
      `<p style="margin-top:12px">Type <b>RESTORE</b> to confirm.</p></div>`,
    icon: 'warning',
    input: 'text',
    inputPlaceholder: 'RESTORE',
    showCancelButton: true,
    confirmButtonText: 'Restore backup',
    confirmButtonColor: '#e11d48',
    cancelButtonColor: '#1e293b',
    preConfirm: (value) => {
      if ((value || '').trim().toUpperCase() !== 'RESTORE') {
        Swal.showValidationMessage('Type RESTORE to confirm');
        return false;
      }
      return value;
    },
  });
  if (!res.isConfirmed) return;
  try {
    await adminApi(`${API}/${encodeURIComponent(backup.id)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ confirm: 'RESTORE' }),
    });
    toast.info('Restore started');
  } catch (e) {
    toast.error(e.message);
  }
  reload({ silent: true });
}

export function BackupsPanel() {
  const { data, loading, error, reload } = useAdminData(API);
  const [busy, setBusy] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null); // 0..1 while uploading
  const [highlight, setHighlight] = useState(null);
  const fileInput = useRef(null);
  // Backup-type chips (client-side filter of the list on screen).
  const [kindFilter, setKindFilter] = useState('all');
  const kindChips = useMemo(() => {
    const list = data?.backups ?? [];
    const count = (k) => list.filter((b) => b.kind === k).length;
    return [
      { key: 'all', label: 'All', count: list.length },
      ...Object.entries(KIND)
        .map(([key, k]) => ({ key, label: k.text, count: count(key) }))
        .filter((c) => c.count > 0),
    ];
  }, [data?.backups]);
  const running = Boolean(data?.current);
  const can = data?.can ?? {};

  // Poll while something runs; tell the user when it ends.
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => reload({ silent: true }), POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const result = data?.state?.lastResult;
  useEffect(() => {
    if (!result?.finishedAt || running) return;
    let seen = null;
    try {
      seen = localStorage.getItem(SEEN_RESULT_KEY);
    } catch {
      // Storage blocked: announce it anyway.
    }
    if (seen === result.finishedAt) return;
    showResultToast(result);
    try {
      localStorage.setItem(SEEN_RESULT_KEY, result.finishedAt);
    } catch {
      // Storage blocked: it is announced again on the next visit.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.finishedAt, running]);

  const backupNow = async () => {
    setBusy('create');
    try {
      await adminApi(`${API}/create`, { method: 'POST', body: '{}' });
      toast.info('Backup started');
      reload({ silent: true });
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (!highlight) return undefined;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // so the same file can be chosen again
    if (!file) return;
    if (data?.maxUploadBytes && file.size > data.maxUploadBytes) {
      toast.error(`The file is larger than ${bytes(data.maxUploadBytes)}`);
      return;
    }
    setUploadProgress(0);
    try {
      const res = await adminUploadFile(`${API}/upload`, file, { onProgress: setUploadProgress });
      if (res.alreadyThere) toast.info('That backup is already on the server');
      else toast.success('Backup uploaded. Use Restore on it to bring its data back.');
      setHighlight({ id: res.backup.id });
      reload({ silent: true });
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUploadProgress(null);
    }
  };

  const download = async (backup) => {
    setBusy(`download:${backup.id}`);
    try {
      await adminDownload(`${API}/${encodeURIComponent(backup.id)}/download`, `${backup.id}.sql.gz`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (backup) => {
    const ok = await confirmDialog({
      title: 'Delete this backup?',
      text: `The backup from ${fmtDateTime(backup.createdAt)} is deleted from the server for good.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setBusy(`delete:${backup.id}`);
    try {
      await adminApi(`${API}/${encodeURIComponent(backup.id)}/delete`, { method: 'POST', body: '{}' });
      toast.success('Backup deleted');
      reload({ silent: true });
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-xl border border-slate-800 bg-slate-900" />
        ))}
      </div>
    );
  }
  if (!data) return null;

  const latest = data.backups[0];
  const storage = data.storage;
  const lowDisk = storage.diskFreeBytes < storage.diskTotalBytes * 0.1;
  const shownBackups = kindFilter === 'all' ? data.backups : data.backups.filter((b) => b.kind === kindFilter);

  // Per-row actions, shared by the desktop table and the phone cards.
  const actionsFor = (b, phone = false) => (
    <>
      {can.download && (
        <Button
          variant="secondary"
          size="sm"
          icon={Download}
          busy={busy === `download:${b.id}`}
          onClick={() => download(b)}
          title="Download"
          className={phone ? 'justify-center' : ''}
        >
          <span className={phone ? '' : 'hidden xl:inline'}>Download</span>
        </Button>
      )}
      {can.restore && (
        <Button
          variant="secondary"
          size="sm"
          icon={RotateCcw}
          disabled={running}
          onClick={() => restoreFlow(b, reload)}
          title="Restore"
          className={phone ? 'justify-center' : ''}
        >
          <span className={phone ? '' : 'hidden xl:inline'}>Restore</span>
        </Button>
      )}
      {can.delete && (
        <Button
          variant="danger"
          size="sm"
          icon={Trash2}
          busy={busy === `delete:${b.id}`}
          disabled={running}
          onClick={() => remove(b)}
          title="Delete"
          className={phone ? 'justify-center' : ''}
        >
          {phone ? 'Delete' : null}
        </Button>
      )}
    </>
  );
  const phoneActionCount = [can.download, can.restore, can.delete].filter(Boolean).length;
  const PHONE_ACTION_COLS = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' };

  return (
    <div className="space-y-3 sm:space-y-4">

      {running && <RunningBanner current={data.current} />}

      <SummaryStrip
        cells={[
          { label: 'Latest backup', value: ago(latest?.createdAt) },
          { label: 'Backups kept', value: storage.count },
          { label: 'Space used', value: bytes(storage.bytes) },
          { label: 'Free disk', value: bytes(storage.diskFreeBytes), tone: lowDisk ? 'text-amber-300' : 'text-white' },
        ]}
      />

      <div className="grid items-stretch gap-3 sm:gap-4 lg:grid-cols-3">
        <Card className="flex h-full min-w-0 flex-col p-4 sm:p-5 lg:col-span-2">
          <div className="flex flex-col gap-3 border-b border-slate-800 pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                <HardDrive className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="font-display text-base font-bold text-white">Status</p>
                <p className="break-words text-xs text-slate-500">
                  {data.config.enabled
                    ? `Every ${data.config.intervalHours} h · kept ${data.config.retentionDays} days`
                    : 'Automatic backups are off'}
                </p>
              </div>
            </div>
            <NextBackupCountdown
              dueAt={data.nextScheduledAt}
              enabled={data.config.enabled}
              running={running}
              onDue={() => reload({ silent: true })}
            />
          </div>
          <div className="mt-2 grid gap-x-8 divide-y divide-slate-800 sm:grid-cols-2 sm:divide-y-0">
            <div className="divide-y divide-slate-800">
              <Row label="Latest backup">
                <span title={latest ? fmtDateTime(latest.createdAt) : undefined}>{ago(latest?.createdAt)}</span>
              </Row>
              <Row label="Last scheduled">{ago(data.lastScheduledAt)}</Row>
              <Row label="Next scheduled">
                {data.nextScheduledAt ? fmtDateTime(data.nextScheduledAt) : 'off'}
              </Row>
            </div>
            <div className="divide-y divide-slate-800">
              <Row label="Backups kept">{storage.count}</Row>
              <Row label="Space used">{bytes(storage.bytes)}</Row>
              <Row label="Free disk space">
                <span className={lowDisk ? 'text-amber-300' : ''}>
                  {bytes(storage.diskFreeBytes)} of {bytes(storage.diskTotalBytes)}
                </span>
              </Row>
            </div>
          </div>
          {data.state?.lastScheduledRun && !data.state.lastScheduledRun.ok && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span className="min-w-0 break-words">
                The last scheduled backup failed ({fmtDateTime(data.state.lastScheduledRun.finishedAt)}):{' '}
                {data.state.lastScheduledRun.message}. It is retried every 15 minutes.
              </span>
            </div>
          )}
          {can.create && (
            <div className="mt-auto flex justify-end pt-4">
              <Button
                icon={DatabaseBackup}
                busy={busy === 'create'}
                disabled={running}
                onClick={backupNow}
                className="w-full justify-center sm:w-auto"
              >
                Back up now
              </Button>
            </div>
          )}
        </Card>

        <ScheduleCard data={data} canEdit={Boolean(can.edit)} onSaved={() => reload({ silent: true })} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-800 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <p className="font-display text-sm font-bold text-white">Backups</p>
            <span className="hidden items-center gap-1 text-xs text-slate-500 sm:flex">
              <Info className="h-3.5 w-3.5" /> Keep downloaded copies off the server
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {data.backups.length > 0 && (
              <StatusChips value={kindFilter} onChange={setKindFilter} items={kindChips} />
            )}
            {can.restore && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".gz,.sql,application/gzip"
                  className="hidden"
                  onChange={upload}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Upload}
                  busy={uploadProgress != null}
                  onClick={() => fileInput.current?.click()}
                  title="Upload a backup file downloaded earlier, to restore it"
                  className="w-full justify-center sm:w-auto"
                >
                  {uploadProgress == null
                    ? 'Upload backup'
                    : uploadProgress < 1
                      ? `Uploading ${Math.round(uploadProgress * 100)}%`
                      : 'Checking…'}
                </Button>
              </>
            )}
          </div>
        </div>
        {data.backups.length === 0 ? (
          <div className="p-5">
            <EmptyState
              plain
              icon={DatabaseBackup}
              title="No backups yet"
              hint={data.config.enabled ? 'First one runs within 15 min' : 'Use Back up now'}
            />
          </div>
        ) : shownBackups.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No backups of this type</div>
        ) : (
          <>
            {/* Phone: one card per backup, no sideways scroll */}
            <div className="divide-y divide-slate-800 md:hidden">
              {shownBackups.map((b) => (
                <div
                  key={b.id}
                  className={`px-4 py-3 transition-colors duration-700 ${highlight?.id === b.id ? 'bg-emerald-500/10' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-white">{fmtDateTime(b.createdAt)}</p>
                      <p className="text-xs text-slate-500">{ago(b.createdAt)}</p>
                    </div>
                    <div className="shrink-0">
                      <KindBadge kind={b.kind} />
                    </div>
                  </div>
                  <p className="mt-1 break-all font-mono text-[11px] text-slate-600">{b.id}</p>
                  <MiniGrid
                    cols="grid-cols-3"
                    items={[
                      ['Rows', b.totalRows.toLocaleString('en-IN')],
                      ['Tables', b.tables],
                      ['Size', bytes(b.sizeBytes)],
                    ]}
                  />
                  {phoneActionCount > 0 && (
                    <div className={`mt-3 grid gap-2 ${PHONE_ACTION_COLS[phoneActionCount]}`}>{actionsFor(b, true)}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/40 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-2 font-semibold">Created</th>
                    <th className="px-5 py-2 font-semibold">Type</th>
                    <th className="px-5 py-2 text-right font-semibold">Rows</th>
                    <th className="px-5 py-2 text-right font-semibold">Size</th>
                    <th className="px-5 py-2 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {shownBackups.map((b) => (
                    <tr
                      key={b.id}
                      className={`text-slate-300 transition-colors duration-700 ${
                        highlight?.id === b.id ? 'bg-emerald-500/10' : ''
                      }`}
                    >
                      <td className="px-5 py-2.5">
                        <span className="font-medium text-white">{fmtDateTime(b.createdAt)}</span>
                        <span className="ml-2 text-xs text-slate-500">{ago(b.createdAt)}</span>
                        <span className="block font-mono text-[11px] text-slate-600">{b.id}</span>
                      </td>
                      <td className="px-5 py-2.5">
                        <KindBadge kind={b.kind} />
                        {b.kind === 'uploaded' && b.uploadedAt && (
                          <span className="mt-0.5 block text-[11px] text-slate-500" title={fmtDateTime(b.uploadedAt)}>
                            uploaded {ago(b.uploadedAt)}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">
                        {b.totalRows.toLocaleString('en-IN')}
                        <span className="block text-[11px] text-slate-500">{b.tables} tables</span>
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">{bytes(b.sizeBytes)}</td>
                      <td className="px-5 py-2.5">
                        <div className="flex justify-end gap-1.5">{actionsFor(b)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {data.state?.lastRestore && (
        <p className="break-words text-xs text-slate-500">
          Last restore: <span className="font-mono">{data.state.lastRestore.backupId}</span> on{' '}
          {fmtDateTime(data.state.lastRestore.finishedAt)}
          {data.state.lastRestore.safetyBackup && (
            <>
              {' '}· the data before it is in <span className="font-mono">{data.state.lastRestore.safetyBackup}</span>
            </>
          )}
        </p>
      )}
    </div>
  );
}
