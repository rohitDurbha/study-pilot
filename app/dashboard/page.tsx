'use client';

import dynamic from 'next/dynamic';
import { Spinner } from '@/app/ui/dashboard/redirect';

const DashboardView = dynamic(() => import('./dashboard-view'), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center bg-paper">
      <Spinner label="Opening your study desk" />
    </div>
  ),
});

export default function DashboardPage() {
  return <DashboardView />;
}
