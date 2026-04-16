'use client';

import { useState } from 'react';
import Card, { CardHeader } from '@/components/ui/Card';
import ScheduleForm from '@/components/schedule/ScheduleForm';
import ScheduleList from '@/components/schedule/ScheduleList';
import AuthGuard from '@/components/auth/AuthGuard';

export default function SchedulePage() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <AuthGuard>
    <div className="max-w-6xl mx-auto px-6 py-10">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-text-light">Schedule Posts</h1>
        <p className="text-sm text-text-helper mt-0.5">
          Schedule your videos for automatic publishing to TikTok
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Form — narrower column */}
        <div className="lg:col-span-2">
          <Card padding="lg">
            <CardHeader
              title="New Scheduled Post"
              description="Choose a video, account, and publish time"
            />
            <ScheduleForm onScheduled={() => setRefreshKey((k) => k + 1)} />
          </Card>
        </div>

        {/* List — wider column */}
        <div className="lg:col-span-3">
          <Card padding="lg">
            <CardHeader
              title="All Scheduled Posts"
              description="Upcoming and past scheduled publications"
            />
            <ScheduleList refreshKey={refreshKey} />
          </Card>
        </div>
      </div>
    </div>
    </AuthGuard>
  );
}
