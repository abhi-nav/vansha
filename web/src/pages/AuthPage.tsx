import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import type { Me } from '../types';
import { ErrorNote, Logo, Spinner } from '../components/ui';

/** Only allow in-app paths so a crafted link cannot bounce people to another site. */
export const safeNext = (next: string | null) => (next && /^\/(?!\/)/.test(next) && !next.includes('\\') ? next : '/app');

export function AuthPage({ mode }: { mode: 'signup' | 'login' }) {
  const { me, loading, setMe } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const [name, setName] = useState('');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';
  const invited = next.startsWith('/invite/');

  if (loading) return <Spinner />;
  if (me?.user) return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (signup && password.length < 8) return setError('Use at least 8 characters for your password');
    setBusy(true);
    try {
      const out = await api<Me>('POST', signup ? '/auth/signup' : '/auth/login', signup ? { name, email, password, familyName: familyName || undefined } : { email, password });
      setMe(out);
      navigate(next, { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const other = `${signup ? '/login' : '/signup'}?${new URLSearchParams({ ...(params.get('next') ? { next } : {}), ...(email ? { email } : {}) })}`;

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-3xl font-semibold">{signup ? 'Create your account' : 'Welcome back'}</h1>
          <p className="mt-2 text-sm text-ink-soft">
            {invited ? 'Sign in or create an account to open the tree you were invited to.' : signup ? 'Free to start. Your first tree takes about a minute.' : 'Sign in to continue building your tree.'}
          </p>
          {params.get('reset') && <p className="mt-6 rounded-lg border border-forest-100 bg-forest-50 px-3 py-2 text-sm text-forest-700">Password changed. Sign in with the new one.</p>}
          <form onSubmit={submit} className="mt-8 space-y-4">
            {signup && (
              <div>
                <label className="label" htmlFor="name">Your name</label>
                <input id="name" className="input" required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input id="email" className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!signup} />
            </div>
            <div>
              <div className="flex items-baseline justify-between">
                <label className="label" htmlFor="password">Password</label>
                {!signup && <Link to="/forgot" className="text-xs font-medium text-forest-600 hover:underline">Forgot password?</Link>}
              </div>
              <div className="relative">
                <input id="password" className="input pr-10" type={show ? 'text' : 'password'} required minLength={signup ? 8 : 1} autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={signup ? 'pw-hint' : undefined} />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-mute hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {signup && <p id="pw-hint" className="mt-1 text-xs text-ink-mute">At least 8 characters.</p>}
            </div>
            {signup && !invited && (
              <div>
                <label className="label" htmlFor="family">Name for your family space <span className="font-normal text-ink-mute">(optional)</span></label>
                <input id="family" className="input" maxLength={80} placeholder={name.trim() ? `${name.trim().split(/\s+/).pop()} family` : 'e.g. Paudel family'} value={familyName} onChange={(e) => setFamilyName(e.target.value)} />
              </div>
            )}
            <ErrorNote>{error}</ErrorNote>
            <button className="btn-primary w-full !py-2.5" disabled={busy}>{busy ? 'One moment…' : signup ? 'Create account' : 'Sign in'}</button>
          </form>
          <p className="mt-6 text-center text-sm text-ink-soft">
            {signup ? 'Already have an account?' : 'New here?'}{' '}
            <Link to={other} className="font-medium text-forest-600 hover:underline">{signup ? 'Sign in' : 'Create an account'}</Link>
          </p>
        </div>
      </div>

      <div className="relative hidden overflow-hidden bg-forest-700 lg:block">
        <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'radial-gradient(#fff 1px, transparent 1px)', backgroundSize: '24px 24px' }} />
        <div className="relative flex h-full flex-col justify-center px-16 text-paper">
          <p className="font-display text-4xl font-medium leading-tight">Every family has someone who remembers. Give them a place to write it down.</p>
          <p className="mt-6 text-sm text-forest-100">One person starts the tree. Relatives fill in what they know.</p>
          <ul className="mt-10 space-y-3 text-sm text-forest-100">
            {['Add relatives from any card in two clicks', 'Invite family as viewers or editors', 'Import a tree you already started elsewhere'].map((t) => (
              <li key={t} className="flex items-center gap-3"><span className="h-1.5 w-1.5 rounded-full bg-clay-400" />{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
