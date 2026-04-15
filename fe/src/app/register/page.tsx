'use client';

import { useState, FormEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

export default function RegisterPage() {
  const { register } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [registered, setRegistered] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      await register(email, password, name);
      setRegistered(true);
    } catch (err) {
      setError((err as Error).message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  if (registered) {
    return (
      <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
        <div className="w-full max-w-sm text-center">
          <div className="w-12 h-12 rounded-full bg-action-blue/10 border border-action-blue/20 flex items-center justify-center mx-auto mb-4">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" stroke="#1060ff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-text-light mb-2">Check your email</h1>
          <p className="text-sm text-text-helper mb-6 leading-relaxed">
            We&apos;ve sent a verification link to{' '}
            <span className="text-text-secondary">{email}</span>.
            <br />
            Click the link to activate your account.
          </p>
          <Link
            href="/dashboard"
            className="text-sm text-link-blue hover:underline"
          >
            Continue to dashboard →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold text-text-light text-center mb-1">
          Create your account
        </h1>
        <p className="text-sm text-text-helper text-center mb-8">
          Start scheduling TikTok posts for free
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="Name"
            type="text"
            placeholder="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            label="Password"
            type="password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Input
            label="Confirm Password"
            type="password"
            placeholder="Repeat your password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />

          {error && (
            <p className="text-sm text-[#f05252]">{error}</p>
          )}

          <Button
            type="submit"
            loading={loading}
            className="w-full justify-center bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
          >
            Create Account
          </Button>
        </form>

        <p className="text-sm text-text-helper text-center mt-6">
          Already have an account?{' '}
          <Link href="/login" className="text-link-blue hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
