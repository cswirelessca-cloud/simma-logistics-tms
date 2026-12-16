import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { inputCls } from '@/components/ui';

export default function AuthScreen() {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          setError('Incorrect email or password. Please try again.');
        }
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { full_name: fullName.trim() } },
        });
        if (error) {
          setError('Could not create the account. Check the details and try again.');
        } else if (data.session) {
          setNotice(null);
        } else {
          setNotice('Account created. You can sign in now.');
          setMode('signin');
        }
      } else {
        // password reset mode
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/`,
        });
        if (error) {
          setError('Could not send the password reset email. Please try again.');
        } else {
          setNotice('Password reset email sent. Check your inbox.');
          setMode('signin');
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-gray-100">
      <div className="hidden w-1/2 flex-col justify-between bg-slate-900 p-12 lg:flex">
        <div className="flex h-16 w-64 items-center justify-center rounded-xl bg-white p-2">
          <img
            src="/Simma_Logistics.png"
            alt="Simma Logistics"
            className="max-h-full w-full object-contain"
          />
        </div>
        <p className="mt-3 text-sm font-medium text-slate-300">CrossBorder Dispatch System</p>
        <div>
          <h1 className="text-3xl font-semibold leading-tight text-white">
            Canada–USA dispatch management, in one place.
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
            Track carriers, trucks and drivers across the border with live
            compliance status for insurance and FAST cards.
          </p>
        </div>
        <p className="text-xs text-slate-400">
          Internal use only. Contact your administrator for access.
        </p>
      </div>

      <div className="flex w-full items-center justify-center p-6 lg:w-1/2">
        <div className="w-full max-w-sm">
          <div className="mb-8 space-y-3 lg:hidden">
            <div className="flex h-14 w-56 items-center justify-center rounded-xl bg-white p-1.5 shadow-sm">
              <img
                src="/Simma_Logistics.png"
                alt="Simma Logistics"
                className="max-h-full w-full object-contain"
              />
            </div>
            <p className="text-sm font-semibold text-gray-900">CrossBorder Dispatch System</p>
          </div>

          <h2 className="text-2xl font-semibold text-gray-900">
            {mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Reset password'}
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            {mode === 'signin'
              ? 'Drivers and dispatch staff sign in here. Driver accounts must be linked by an admin before assignments appear.'
              : mode === 'signup'
              ? 'Create a driver account. Ask an admin to link it to your driver record before dispatch assignments appear.'
              : 'Enter your email to receive password recovery instructions.'}
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-600">
                  Full name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className={inputCls}
                  placeholder="Jane Doe"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputCls}
                placeholder="you@company.com"
              />
            </div>
            {(mode === 'signin' || mode === 'signup') && (
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-600">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputCls}
                  placeholder="••••••••"
                />
              </div>
            )}

            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            {notice && (
              <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create driver account' : 'Send recovery email'}
            </button>
          </form>

          {mode === 'signin' && (
            <button
              type="button"
              onClick={() => {
                setMode('reset');
                setError(null);
                setNotice(null);
              }}
              className="mt-3 w-full text-center text-sm font-medium text-slate-700 hover:text-slate-900"
            >
              Forgot password?
            </button>
          )}

          <button
            onClick={() => {
              if (mode === 'signin') {
                setMode('signup');
              } else if (mode === 'signup') {
                setMode('signin');
              } else {
                setMode('signin');
                setNotice(null);
              }
              setError(null);
            }}
            className="mt-4 w-full text-center text-sm text-gray-500 hover:text-gray-700"
          >
            {mode === 'signin'
              ? "Don't have an account? Create one"
              : mode === 'signup'
              ? 'Already have an account? Sign in'
              : 'Back to sign in'}
          </button>

          <div className="mt-8 rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">
              Demo accounts — password demo1234
            </p>
            <ul className="mt-2 space-y-1 text-sm text-gray-600">
              <li>admin@demo.com — Admin</li>
              <li>dispatcher@demo.com — Dispatcher</li>
              <li>driver@demo.com — Driver</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
