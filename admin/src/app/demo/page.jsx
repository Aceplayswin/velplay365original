'use client';

// The demo console opens on its dashboard. Demo database status and controls
// moved to Settings ▸ Demo.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function DemoIndexRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/demo/dashboard');
  }, [router]);
  return null;
}
