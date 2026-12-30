import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Globe, Link as LinkIcon, Trash2 } from 'lucide-react';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import type { Role } from '../types';
import { AiSettingsDialog, AiShareToggle } from './AiSettings';
import { Avatar, ErrorNote, Modal, RoleBadge, Spinner, copyText, useToast } from './ui';

interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
}
interface Invite {
  id: string;
  email: string;
  role: 'editor' | 'viewer';
  token: string;
  expiresAt: string;
}

export function ShareDialog({ treeId, treeName, orgName, role, onClose }: { treeId: string; treeName: string; orgName: string; role: Role; onClose: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const isOwner = role === 'owner';
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [publicToken, setPublicToken] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('viewer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiKey, setAiKey] = useState(false);
  const [fresh, setFresh] = useState<(Invite & { emailed: boolean }) | null>(null);

  const load = useCallback(async () => {
    const d = await api<{ members: Member[]; invites: Invite[]; publicToken: string | null }>('GET', `/trees/${treeId}/members`);
    setMembers(d.members);
    setInvites(d.invites);
    setPublicToken(d.publicToken);
  }, [treeId]);
  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`;
  const publicUrl = publicToken ? `${window.location.origin}/s/${publicToken}` : '';
  const copy = async (text: string, what: string) => {
    const ok = await copyText(text);
    toast(ok ? `${what} copied` : 'Copy failed. Select the link and copy it by hand.', ok ? 'ok' : 'error');
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { invite, emailed } = await api<{ invite: Invite; emailed: boolean }>('POST', `/trees/${treeId}/invites`, { email, role: inviteRole });
      setFresh({ ...invite, emailed });
      setEmail('');
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      await load();
      if (done) toast(done);
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <Modal title={`Share “${treeName}”`} onClose={onClose} wide>
      {!members ? (
        error ? <ErrorNote>{error}</ErrorNote> : <Spinner />
      ) : (
        <div className="space-y-6">
          {isOwner && (
            <form onSubmit={invite} className="space-y-3">
              <p className="text-sm text-ink-soft">
                Invite a relative by email. They get a link, join <strong className="font-semibold text-ink">{orgName}</strong> and see this tree with the access you choose.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input className="input flex-1" type="email" required placeholder="relative@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address" />
                <select className="input sm:w-52" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')} aria-label="Access level">
                  <option value="viewer">Viewer — can look</option>
                  <option value="editor">Editor — can change</option>
                </select>
                <button className="btn-primary shrink-0" disabled={busy || !email}>{busy ? 'Sending…' : me?.emailEnabled ? 'Send invite' : 'Create invite'}</button>
              </div>
              <ErrorNote>{error}</ErrorNote>
              {fresh && (
                <div className="rounded-xl border border-forest-100 bg-forest-50 p-3">
                  <p className="mb-2 text-sm text-forest-700">
                    {fresh.emailed ? (
                      <>Invitation emailed to <strong>{fresh.email}</strong>. You can also send them this link yourself.</>
                    ) : me?.emailEnabled ? (
                      <>The email to <strong>{fresh.email}</strong> could not be sent. Send them this link yourself.</>
                    ) : (
                      <>Invitation ready for <strong>{fresh.email}</strong>. This server does not send email yet, so send them this link yourself.</>
                    )}{' '}
                    It only works for that address, once, within 14 days.
                  </p>
                  <div className="flex gap-2">
                    <input readOnly className="input flex-1 font-mono !text-xs" value={inviteUrl(fresh.token)} onFocus={(e) => e.target.select()} aria-label="Invitation link" />
                    <button type="button" className="btn-secondary shrink-0" onClick={() => void copy(inviteUrl(fresh.token), 'Invitation link')}>
                      <Copy size={14} /> Copy
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          <div>
            <h3 className="mb-2 font-sans text-[11px] font-semibold uppercase tracking-wider text-ink-mute">People with access</h3>
            <ul className="divide-y divide-sand-200 rounded-xl border border-sand-200">
              {members.map((m) => (
                <li key={m.userId} className="flex items-center gap-3 px-3 py-2.5">
                  <Avatar name={m.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.name}{m.userId === me?.user?.id && <span className="font-normal text-ink-mute"> (you)</span>}</p>
                    <p className="truncate text-xs text-ink-mute">{m.email}</p>
                  </div>
                  {isOwner && m.role !== 'owner' ? (
                    <>
                      <select className="input !w-28 !py-1.5" value={m.role} aria-label={`Access for ${m.name}`} onChange={(e) => void act(() => api('PATCH', `/trees/${treeId}/members/${m.userId}`, { role: e.target.value }), 'Access updated')}>
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                      <button className="rounded-lg p-2 text-ink-mute hover:bg-clay-50 hover:text-clay-600" aria-label={`Remove ${m.name}`} onClick={() => void act(() => api('DELETE', `/trees/${treeId}/members/${m.userId}`), `${m.name} no longer has access`)}>
                        <Trash2 size={15} />
                      </button>
                    </>
                  ) : (
                    <RoleBadge role={m.role} />
                  )}
                </li>
              ))}
              {invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 bg-sand-100/60 px-3 py-2.5">
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full border border-dashed border-sand-400 text-ink-mute"><LinkIcon size={14} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{i.email}</p>
                    <p className="text-xs text-ink-mute">Invited as {i.role} · not joined yet</p>
                  </div>
                  <button className="btn-ghost !px-2.5 !py-1.5 !text-xs" onClick={() => void copy(inviteUrl(i.token), 'Invitation link')}><Copy size={13} /> Copy link</button>
                  <button className="rounded-lg p-2 text-ink-mute hover:bg-clay-50 hover:text-clay-600" aria-label={`Cancel invitation for ${i.email}`} onClick={() => void act(() => api('DELETE', `/trees/${treeId}/invites/${i.id}`), 'Invitation cancelled')}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {isOwner && <AiShareToggle key={String(aiKey)} treeId={treeId} treeName={treeName} onNeedKey={() => setAiKey(true)} />}
          {aiKey && <AiSettingsDialog onClose={() => setAiKey(false)} />}

          {isOwner && (
            <div className="rounded-xl border border-sand-200 p-4">
              <div className="flex items-start gap-3">
                <Globe size={18} className="mt-0.5 shrink-0 text-ink-soft" />
                <div className="flex-1">
                  <p className="text-sm font-medium">Public view-only link</p>
                  <p className="text-xs text-ink-mute">Anyone with the link can see names, dates and photos without signing in. Notes stay private.</p>
                </div>
                <button
                  role="switch"
                  aria-checked={!!publicToken}
                  aria-label="Public link"
                  onClick={() => void act(async () => setPublicToken((await api<{ publicToken: string | null }>('POST', `/trees/${treeId}/public-link`, { enabled: !publicToken })).publicToken))}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${publicToken ? 'bg-forest-500' : 'bg-sand-300'}`}
                >
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${publicToken ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
              {publicToken && (
                <div className="mt-3 flex gap-2">
                  <input readOnly className="input flex-1 font-mono !text-xs" value={publicUrl} onFocus={(e) => e.target.select()} aria-label="Public link" />
                  <button className="btn-secondary shrink-0" onClick={() => void copy(publicUrl, 'Public link')}><Copy size={14} /> Copy</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
