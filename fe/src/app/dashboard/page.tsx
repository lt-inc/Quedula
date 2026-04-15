'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { Account, Schedule, Video } from '@/lib/api';
import { apiGet, apiPost } from '@/lib/api';
import Card, { CardHeader } from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import AuthGuard from '@/components/auth/AuthGuard';
import { useAuth } from '@/lib/auth';
import AccountCard from '@/components/accounts/AccountCard';
import VideoList from '@/components/videos/VideoList';
import ScheduleList from '@/components/schedule/ScheduleList';
import Spinner from '@/components/ui/Spinner';

interface Stats {
  accounts: number;
  videos: number;
  pending: number;
  published: number;
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const { user, refreshUser } = useAuth();
  const [resending, setResending] = useState(false);

  useEffect(() => {
    Promise.all([
      apiGet<Account[]>('/accounts'),
      apiGet<Video[]>('/videos'),
      apiGet<Schedule[]>('/schedules'),
    ])
      .then(([accs, vids, scheds]) => {
        setAccounts(accs.slice(0, 3));
        setStats({
          accounts: accs.length,
          videos: vids.length,
          pending: scheds.filter((s) => s.status === 'pending').length,
          published: scheds.filter((s) => s.status === 'published').length,
        });
      })
      .catch(() => {
        // Silently fail — sub-components show their own errors
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <AuthGuard>
    <div className="max-w-6xl mx-auto px-6 py-10">
      {/* Page header */}
      <div className="flex items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-xl font-semibold text-text-light">Dashboard</h1>
          <p className="text-sm text-text-helper mt-0.5">Overview of your accounts, videos, and scheduled posts</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/upload">
            <Button variant="primary">Upload Video</Button>
          </Link>
          <Link href="/schedule">
            <Button variant="primary">Schedule Post</Button>
          </Link>
        </div>
      </div>

      {/* Email verification banner */}
      {user && !user.email_verified && (
        <div className="mb-6 rounded-card border border-[#f59e0b]/30 bg-[#f59e0b]/5 p-4 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-[#f59e0b]">Email not verified</p>
            <p className="text-xs text-text-helper mt-0.5">
              Check your inbox for a verification link. Some features may be limited.
            </p>
          </div>
          <button
            onClick={async () => {
              setResending(true);
              try {
                await apiPost('/auth/resend-verification', {});
                await refreshUser();
              } catch {}
              setResending(false);
            }}
            disabled={resending}
            className="shrink-0 text-xs px-3 py-1.5 rounded-standard border border-[#f59e0b]/30 text-[#f59e0b] hover:bg-[#f59e0b]/10 transition-colors disabled:opacity-50"
          >
            {resending ? 'Sending\u2026' : 'Resend'}
          </button>
        </div>
      )}

      {/* Stats row */}
      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Spinner size={20} color="#656a76" />
        </div>
      ) : stats ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
          {[
            { label: 'Connected Accounts', value: stats.accounts },
            { label: 'Uploaded Videos', value: stats.videos },
            { label: 'Pending Posts', value: stats.pending },
            { label: 'Published', value: stats.published },
          ].map((s) => (
            <div
              key={s.label}
              className="rounded-card border border-border-subtle bg-surface-dark p-4 shadow-whisper"
            >
              <p className="text-2xl font-semibold text-text-light">{s.value}</p>
              <p className="text-xs text-text-helper mt-0.5">{s.label}</p>
            </div>
          ))}
        </div>
      ) : null}

      {/* Three sections */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Connected Accounts */}
        <Card padding="md">
          <CardHeader
            title="Connected Accounts"
            action={
              <a
                href="/api/auth/tiktok"
                className="text-xs text-link-blue hover:underline"
              >
                + Connect
              </a>
            }
          />
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Spinner size={18} color="#656a76" />
            </div>
          ) : accounts.length === 0 ? (
            <div className="text-center py-6">
              <p className="text-sm text-text-helper mb-3">No accounts connected</p>
              <a
                href="/api/auth/tiktok"
                className="inline-flex items-center gap-2 text-xs px-3 py-2 rounded-standard
                  bg-surface-darkest text-text-secondary border border-border-subtle
                  hover:border-[rgba(178,182,189,0.65)] transition-colors"
              >
                Connect TikTok
              </a>
            </div>
          ) : (
            <div className="space-y-3">
              {accounts.map((a) => (
                <AccountCard
                  key={a.id}
                  account={a}
                  onDisconnected={(id) => setAccounts((prev) => prev.filter((x) => x.id !== id))}
                  onRefreshed={(updated) =>
                    setAccounts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
                  }
                />
              ))}
              {stats && stats.accounts > 3 && (
                <Link href="/accounts" className="text-xs text-link-blue hover:underline block text-center pt-1">
                  View all {stats.accounts} accounts →
                </Link>
              )}
            </div>
          )}
        </Card>

        {/* Recent Videos */}
        <Card padding="md">
          <CardHeader
            title="Recent Videos"
            action={
              <Link href="/upload" className="text-xs text-link-blue hover:underline">
                Upload
              </Link>
            }
          />
          <VideoList limit={5} />
        </Card>

        {/* Upcoming Schedules */}
        <Card padding="md">
          <CardHeader
            title="Upcoming Schedules"
            action={
              <Link href="/schedule" className="text-xs text-link-blue hover:underline">
                Schedule
              </Link>
            }
          />
          <ScheduleList limit={5} />
        </Card>
      </div>
    </div>
    </AuthGuard>
  );
}
