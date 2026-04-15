'use client';

import { useState, FormEvent } from 'react';
import Link from 'next/link';
import { apiPost } from '@/lib/api';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiPost('/auth/forgot-password', { email });
      setSent(true);
    } catch (err) {
      setError((err as Error).message || 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] px-6">
      <div className="w-full max-w-sm">
        {sent ? (
          <div className="text-center">
            <div className="w-12 h-12 rounded-full bg-[#22c55e]/10 border border-[#22c55e]/20 flex items-center justify-center mx-auto mb-4">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 13l4 4L19 7" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <h1 className="text-xl font-semibold text-text-light mb-2">Check your email</h1>
            <p className="text-sm text-text-helper mb-6 leading-relaxed">
              If an account exists for <span className="text-text-secondary">{email}</span>,
              we&apos;ve sent a password reset link. Check your inbox and spam folder.
            </p>
            <Link
              href="/login"
              className="text-sm text-link-blue hover:underline"
            >
              &larr; Back to login
            </Link>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-text-light text-center mb-1">
              Reset your password
            </h1>
            <p className="text-sm text-text-helper text-center mb-8">
              Enter your email and we&apos;ll send you a reset link
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <Input
                label="Email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />

              {error && <p className="text-sm text-[#f05252]">{error}</p>}

              <Button
                type="submit"
                loading={loading}
                className="w-full justify-center bg-action-blue text-white border-[rgba(16,96,255,0.5)] hover:bg-[#0a50e0]"
              >
                Send Reset Link
              </Button>
            </form>

            <p className="text-sm text-text-helper text-center mt-6">
              Remember your password?{' '}
              <Link href="/login" className="text-link-blue hover:underline">
                Sign in
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
