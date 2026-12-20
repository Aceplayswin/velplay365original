'use client';

// System ▸ Backups. AdminShell hides the page from roles without the
// `backups` view grant; the panel shows each action only when the role has it.

import { AdminShell } from '@/components/admin/AdminShell';
import { BackupsPanel } from '@/components/admin/DbBackups';

export default function BackupsPage() {
  return (
    <AdminShell title="Backups" subtitle="Copies, restore and retention">
      <BackupsPanel />
    </AdminShell>
  );
}
