'use client';

// Web order now lives as a tab on the Games page; keep old links working.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function GameOrderRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/games?tab=order');
  }, [router]);
  return null;
}
