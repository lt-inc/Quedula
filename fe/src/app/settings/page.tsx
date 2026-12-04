'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/lib/auth';
import { apiPatch, apiPost } from '@/lib/api';
import PublishingAPISettings from '@/components/auth/PublishingAPISettings';
import AuthGuard from '@/components/auth/AuthGuard';
import Card, { CardHeader } from '@/components/ui/Card';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

export default function SettingsPage() {
  const t = useTranslations('settings');
  const { user, refreshUser, logout } = useAuth();
  const router = useRouter();

  // Profile
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [emailPassword, setEmailPassword] = useState('');
  const [profileMsg, setProfileMsg] = useState('');
  const [profileErr, setProfileErr] = useState('');
  const [profileLoading, setProfileLoading] = useState(false);

  // Password
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwLoading, setPwLoading] = useState(false);

  // Delete
  const [deletePw, setDeletePw] = useState('');
  const [deleteErr, setDeleteErr] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [showDelete, setShowDelete] = useState(false);

  async function handleProfile(e: FormEvent) {
    e.preventDefault();
    setProfileMsg('');
    setProfileErr('');
    setProfileLoading(true);
    try {
      const body: Record<string, string> = {};
      if (name !== (user?.name || '')) body.name = name;
      if (email !== user?.email) {
        body.email = email;
        body.current_password = emailPassword;
      }
      if (Object.keys(body).length === 0) {
        setProfileErr(t('profile.noChanges'));
        return;
      }
      await apiPatch('/auth/profile', body);
      await refreshUser();
      setEmailPassword('');
      setProfileMsg(t('profile.updated'));
    } catch (err) {
      setProfileErr((err as Error).message);
    } finally {
      setProfileLoading(false);
    }
  }

  async function handlePassword(e: FormEvent) {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    if (newPw.length < 8) {
      setPwErr(t('password.tooShort'));
      return;
    }
    if (newPw !== confirmPw) {
      setPwErr(t('password.mismatch'));
      return;
    }
    setPwLoading(true);
    try {
      await apiPost('/auth/change-password', {
        current_password: currentPw,
        new_password: newPw,
      });
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setPwMsg(t('password.changed'));
    } catch (err) {
      setPwErr((err as Error).message);
    } finally {
      setPwLoading(false);
    }
  }

  async function handleDelete() {
    setDeleteErr('');
    if (!deletePw) {
      setDeleteErr(t('danger.passwordRequired'));
      return;
    }
    setDeleteLoading(true);
    try {
      const res = await fetch('/api/auth/account', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user?.ltid_linked ? { confirmation_email: deletePw } : { password: deletePw }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      await logout();
      router.replace('/');
    } catch (err) {
      setDeleteErr((err as Error).message);
    } finally {
      setDeleteLoading(false);
    }
  }

  return (
    <AuthGuard>
      <div className="max-w-2xl mx-auto px-6 py-10">
        <div className="mb-8">
          <h1 className="text-xl font-semibold text-text-light">{t('title')}</h1>
          <p className="text-sm text-text-helper mt-0.5">
            {t('subtitle')}
          </p>
        </div>

        <PublishingAPISettings />

        {/* Profile */}
        <Card padding="md" className="mb-5">
          <CardHeader title={t('profile.title')} />
          <form onSubmit={handleProfile} className="flex flex-col gap-4 mt-4">
            <Input
              label={t('profile.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('profile.namePlaceholder')}
            />
            <Input
              label={t('profile.email')}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('profile.emailPlaceholder')}
              required
            />
            {email !== user?.email && (
              <Input
                label={t('profile.currentPassword')}
                type="password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                hint={t('profile.currentPasswordHint')}
                required
              />
            )}
            {profileErr && <p className="text-sm text-[#f05252]">{profileErr}</p>}
            {profileMsg && <p className="text-sm text-[#22c55e]">{profileMsg}</p>}
            <div>
              <Button
                type="submit"
                loading={profileLoading}
                className="bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
              >
                {t('profile.save')}
              </Button>
            </div>
          </form>
        </Card>

        {/* Change Password */}
        <Card padding="md" className="mb-5">
          <CardHeader title={t('password.title')} />
          <form onSubmit={handlePassword} className="flex flex-col gap-4 mt-4">
            <Input
              label={t('password.current')}
              type="password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              required
            />
            <Input
              label={t('password.new')}
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              hint={t('password.newHint')}
              required
            />
            <Input
              label={t('password.confirm')}
              type="password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              required
            />
            {pwErr && <p className="text-sm text-[#f05252]">{pwErr}</p>}
            {pwMsg && <p className="text-sm text-[#22c55e]">{pwMsg}</p>}
            <div>
              <Button
                type="submit"
                loading={pwLoading}
                className="bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
              >
                {t('password.submit')}
              </Button>
            </div>
          </form>
        </Card>

        {/* Danger Zone */}
        <Card padding="md" className="border-[#f05252]/30">
          <CardHeader title={t('danger.title')} />
          <p className="text-sm text-text-helper mt-2 mb-4">
            {t('danger.description')}
          </p>
          {!showDelete ? (
            <Button
              onClick={() => setShowDelete(true)}
              className="bg-transparent text-[#f05252] border-[#f05252]/40 hover:bg-[#f05252]/10"
            >
              {t('danger.delete')}
            </Button>
          ) : (
            <div className="flex flex-col gap-3">
              <Input
                label={t(user?.ltid_linked ? 'danger.confirmEmail' : 'danger.confirmPassword')}
                type={user?.ltid_linked ? 'email' : 'password'}
                value={deletePw}
                onChange={(e) => setDeletePw(e.target.value)}
                placeholder={user?.ltid_linked ? user.email : t('danger.enterPassword')}
                required
              />
              {deleteErr && <p className="text-sm text-[#f05252]">{deleteErr}</p>}
              <div className="flex items-center gap-2">
                <Button
                  onClick={handleDelete}
                  loading={deleteLoading}
                  className="bg-[#f05252] text-white border-[#f05252]/60 hover:bg-[#dc2626]"
                >
                  {t('danger.confirmDelete')}
                </Button>
                <Button
                  onClick={() => { setShowDelete(false); setDeletePw(''); setDeleteErr(''); }}
                  className="bg-transparent text-text-helper border-border-subtle hover:text-text-secondary"
                >
                  {t('danger.cancel')}
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </AuthGuard>
  );
}
