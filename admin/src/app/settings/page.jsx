'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { RolesPanel, SettingsTabs, UsersPanel } from '@/components/admin/AccessControl';
import { DemoPanel } from '@/components/admin/DemoSettings';
import { canView } from '@/components/admin/access';
import { AdminShell, EmptyState, useAdminData } from '@/components/admin/AdminShell';

const TAB_COPY = {
  users: ['Settings', 'Console users and the roles assigned to them'],
  roles: ['Settings', 'What each role is allowed to see and do'],
  demo: ['Settings', 'The demo environment: its database, totals and maintenance'],
};

export default function AdminSettingsPage() {
  const { data: access, loading } = useAdminData('/api/v1/admin/access/me');
  const [tab, setTab] = useState('users');
  const showAccess = canView(access, 'access');
  const showDemo = canView(access, 'demo');

  // `?tab=demo` deep-links; a role with only demo access lands there.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'demo') setTab('demo');
  }, []);
  useEffect(() => {
    if (access && !showAccess && showDemo) setTab('demo');
  }, [access, showAccess, showDemo]);

  const switchTab = (next) => {
    setTab(next);
    window.history.replaceState(null, '', next === 'users' ? '/settings' : `/settings?tab=${next}`);
  };

  const [title, subtitle] = TAB_COPY[tab];
  const allowed = (tab === 'demo' && showDemo) || (tab !== 'demo' && showAccess);

  return (
    <AdminShell title={title} subtitle={subtitle}>
      {showAccess || showDemo ? (
        <>
          <SettingsTabs tab={tab} onChange={switchTab} showAccess={showAccess} showDemo={showDemo} />
          {allowed && tab === 'users' && <UsersPanel />}
          {allowed && tab === 'roles' && <RolesPanel />}
          {allowed && tab === 'demo' && <DemoPanel />}
        </>
      ) : !loading ? (
        <EmptyState
          icon={ShieldCheck}
          title="Access restricted"
          hint="Your role does not allow managing console settings."
        />
      ) : null}
    </AdminShell>
  );
}
