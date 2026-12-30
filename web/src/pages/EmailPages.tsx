import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, MailCheck, XCircle } from 'lucide-react';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import { ErrorNote, Logo, Spinner } from '../components/ui';

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 p-6">
      <Logo />
      <div className="card w-full max-w-md p-8">{children}</div>
    </div>
  );
}

/** Landing spot for the "Confirm email" link. */
export function VerifyPage() {
  const { token = '' } = useParams();
  const { me, refresh } = useAuth();
  const [state, setState] = useState<'working' | 'ok' | string>('working');
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return; // the link is single-use; do not post it twice
    sent.current = true;
    api('POST', '/auth/verify', { token })
      .then(() => refresh())
      .then(() => setState('ok'))
      .catch((e) => setState(errorText(e)));
  }, [token, refresh]);
  return (
    <Shell>
      <div className="text-center">
        {state === 'working' ? (
          <Spinner label="Confirming your email" />
        ) : state === 'ok' ? (
          <>
            <CheckCircle2 size={44} className="mx-auto text-forest-500" />
            <h1 className="mt-4 text-2xl font-semibold">Email confirmed</h1>
            <p className="mt-2 text-sm text-ink-soft">Thank you. You can now invite relatives to your trees.</p>
            <Link to={me?.user ? '/app' : '/login'} className="btn-primary mt-6">{me?.user ? 'Go to my trees' : 'Sign in'}</Link>
          </>
        ) : (
          <>
            <XCircle size={44} className="mx-auto text-clay-500" />
            <h1 className="mt-4 text-2xl font-semibold">This link did not work</h1>
            <p className="mt-2 text-sm text-ink-soft">{state}</p>
            <Link to={me?.user ? '/app' : '/login'} className="btn-primary mt-6">{me?.user ? 'Go to my trees' : 'Sign in'}</Link>
          </>
        )}
      </div>
    </Shell>
  );
}

export function ForgotPage() {
  const { me } = useAuth();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('POST', '/auth/forgot', { email });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell>
      {done ? (
        <div className="text-center">
          <MailCheck size={44} className="mx-auto text-forest-500" />
          <h1 className="mt-4 text-2xl font-semibold">Check your inbox</h1>
          <p className="mt-2 text-sm text-ink-soft">
            If an account exists for <strong className="text-ink">{email}</strong>, a link to choose a new password is on its way. It works for one hour.
          </p>
          <Link to="/login" className="btn-secondary mt-6">Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <h1 className="text-2xl font-semibold">Forgot your password?</h1>
            <p className="mt-2 text-sm text-ink-soft">Enter the email you signed up with and we will send a link to choose a new one.</p>
          </div>
          {me && !me.emailEnabled && <ErrorNote>This server is not set up to send email yet, so reset links cannot be delivered. Ask the administrator.</ErrorNote>}
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" className="input" type="email" required autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <ErrorNote>{error}</ErrorNote>
          <button className="btn-primary w-full !py-2.5" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          <p className="text-center text-sm"><Link to="/login" className="font-medium text-forest-600 hover:underline">Back to sign in</Link></p>
        </form>
      )}
    </Shell>
  );
}

export function ResetPage() {
  const { token = '' } = useParams();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError('Use at least 8 characters');
    setBusy(true);
    setError('');
    try {
      await api('POST', '/auth/reset', { token, password });
      await refresh();
      navigate('/login?reset=1', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Shell>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Choose a new password</h1>
          <p className="mt-2 text-sm text-ink-soft">You will be signed out everywhere and can sign in again with the new password.</p>
        </div>
        <div>
          <label className="label" htmlFor="password">New password</label>
          <input id="password" className="input" type="password" required minLength={8} autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="mt-1 text-xs text-ink-mute">At least 8 characters.</p>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <button className="btn-primary w-full !py-2.5" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
      </form>
    </Shell>
  );
}
