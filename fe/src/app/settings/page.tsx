'use client';

import { useState, FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/lib/auth';
import { apiPatch, apiPost } from '@/lib/api';
import PublishingAPISettings from '@/components/auth/PublishingAPISettings';
import AuthGuard from '@/components/auth/AuthGuard';
import PageHeader from '@/components/ui/PageHeader';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

/** A settings section: an h2 and its description on the left, the form on the right, parted by a hairline. */
function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid gap-6 md:grid-cols-[16rem_1fr] py-8 border-t border-rule">
      <div className="min-w-0">
        <h2 id={id} className="text-lg text-ink">{title}</h2>
        {description && <p className="text-sm text-muted mt-2">{description}</p>}
      </div>
      <div className="min-w-0 max-w-xl">{children}</div>
    </section>
  );
}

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

  function closeDelete() {
    setShowDelete(false);
    setDeletePw('');
    setDeleteErr('');
  }

  return (
    <AuthGuard>
      <div className="max-w-container mx-auto px-6 py-10">
        <PageHeader title={t('title')} description={t('subtitle')} />

        <PublishingAPISettings />

        <Section id="settings-profile" title={t('profile.title')}>
          <form onSubmit={handleProfile} className="flex flex-col gap-5">
            <Input
              label={t('profile.name')}
              name="name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('profile.namePlaceholder')}
            />
            <Input
              label={t('profile.email')}
              type="email"
              name="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('profile.emailPlaceholder')}
              required
            />
            {email !== user?.email && (
              <Input
                label={t('profile.currentPassword')}
                type="password"
                autoComplete="current-password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                hint={t('profile.currentPasswordHint')}
                required
              />
            )}
            {profileErr && <p role="alert" className="text-sm text-error">{profileErr}</p>}
            {profileMsg && <p role="status" className="text-sm text-success">{profileMsg}</p>}
            <div>
              <Button type="submit" variant="primary" loading={profileLoading}>
                {t('profile.save')}
              </Button>
            </div>
          </form>
        </Section>

        <Section id="settings-password" title={t('password.title')}>
          <form onSubmit={handlePassword} className="flex flex-col gap-5">
            <Input
              label={t('password.current')}
              type="password"
              autoComplete="current-password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              required
            />
            <Input
              label={t('password.new')}
              type="password"
              autoComplete="new-password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              hint={t('password.newHint')}
              required
            />
            <Input
              label={t('password.confirm')}
              type="password"
              autoComplete="new-password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              required
            />
            {pwErr && <p role="alert" className="text-sm text-error">{pwErr}</p>}
            {pwMsg && <p role="status" className="text-sm text-success">{pwMsg}</p>}
            <div>
              <Button type="submit" variant="secondary" loading={pwLoading}>
                {t('password.submit')}
              </Button>
            </div>
          </form>
        </Section>

        <Section id="settings-danger" title={t('danger.title')} description={t('danger.description')}>
          <Button variant="danger" onClick={() => setShowDelete(true)}>
            {t('danger.delete')}
          </Button>
        </Section>

        <ConfirmDialog
          open={showDelete}
          tone="danger"
          title={t('danger.delete')}
          body={t('danger.description')}
          confirmLabel={t('danger.confirmDelete')}
          cancelLabel={t('danger.cancel')}
          loading={deleteLoading}
          onConfirm={() => void handleDelete()}
          onCancel={closeDelete}
        >
          <Input
            label={t(user?.ltid_linked ? 'danger.confirmEmail' : 'danger.confirmPassword')}
            type={user?.ltid_linked ? 'email' : 'password'}
            autoComplete={user?.ltid_linked ? 'email' : 'current-password'}
            value={deletePw}
            onChange={(e) => setDeletePw(e.target.value)}
            placeholder={user?.ltid_linked ? user.email : t('danger.enterPassword')}
            error={deleteErr || undefined}
            required
          />
        </ConfirmDialog>
      </div>
    </AuthGuard>
  );
}
