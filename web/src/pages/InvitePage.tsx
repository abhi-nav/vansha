import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import { ErrorNote, Logo, RoleBadge, Spinner } from '../components/ui';

interface Info {
  treeName: string;
  orgName: string;
  inviterName: string;
  email: string;
  role: 'editor' | 'viewer';
  status: 'open' | 'used' | 'expired';
}

export function InvitePage() {
  const { token = '' } = useParams();
  const { me, loading, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Info>('GET', `/invites/${token}`).then(setInfo).catch((e) => setError(errorText(e)));
  }, [token]);

  const accept = async () => {
    setBusy(true);
    try {
      const { treeId } = await api<{ treeId: string }>('POST', `/invites/${token}/accept`);
      await refresh();
      navigate(`/tree/${treeId}`, { replace: true });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const q = new URLSearchParams({ next: `/invite/${token}`, ...(info?.email ? { email: info.email } : {}) });

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 p-6">
      <Logo />
      <div className="card w-full max-w-md p-8 text-center">
        {loading || (!info && !error) ? (
          <Spinner />
        ) : !info ? (
          <>
            <h1 className="text-2xl font-semibold">Invitation not found</h1>
            <p className="mt-2 text-sm text-ink-soft">{error}</p>
          </>
        ) : info.status !== 'open' ? (
          <>
            <h1 className="text-2xl font-semibold">{info.status === 'used' ? 'This invitation was already used' : 'This invitation has expired'}</h1>
            <p className="mt-2 text-sm text-ink-soft">Ask {info.inviterName} to send a new one.{me?.user && ' If you already joined, the tree is on your dashboard.'}</p>
            {me?.user && <Link to="/app" className="btn-primary mt-6">Go to my trees</Link>}
          </>
        ) : (
          <>
            <p className="text-sm text-ink-soft">{info.inviterName} invited you to</p>
            <h1 className="mt-1 text-3xl font-semibold">{info.treeName}</h1>
            <p className="mt-3 flex items-center justify-center gap-2 text-sm text-ink-soft">
              {info.orgName} · <RoleBadge role={info.role} />
            </p>
            <p className="mt-4 text-sm text-ink-soft">{info.role === 'editor' ? 'You will be able to add and change people in this tree.' : 'You will be able to look around this tree. The owner can let you edit later.'}</p>
            <div className="mt-6 space-y-3">
              <ErrorNote>{error}</ErrorNote>
              {me?.user && me.user.email !== info.email ? (
                <>
                  <p className="rounded-lg border border-clay-100 bg-clay-50 px-3 py-2 text-sm text-clay-600">
                    This invitation is for <strong>{info.email}</strong>, but you are signed in as {me.user.email}.
                  </p>
                  <button className="btn-secondary w-full !py-2.5" onClick={() => void logout()}>Sign out and use {info.email}</button>
                </>
              ) : me?.user ? (
                <>
                  <button className="btn-primary w-full !py-2.5" onClick={() => void accept()} disabled={busy}>{busy ? 'Joining…' : `Join as ${me.user.name}`}</button>
                  <p className="text-xs text-ink-mute">Signed in as {me.user.email}</p>
                </>
              ) : (
                <>
                  <Link to={`/signup?${q}`} className="btn-primary w-full !py-2.5">Create an account to join</Link>
                  <Link to={`/login?${q}`} className="btn-secondary w-full !py-2.5">I already have an account</Link>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
