import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, LogOut, Sparkles, MailWarning, Plus, Trash2, TreePine, Upload, Users } from 'lucide-react';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import type { Org, TreeSummary } from '../types';
import { AiSettingsDialog } from '../components/AiSettings';
import { Avatar, ErrorNote, Logo, Modal, RoleBadge, Spinner, useToast } from '../components/ui';

interface OrgMember {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'member';
  treeCount: number;
}

const ago = (iso: string) => {
  const mins = Math.max(0, (Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${Math.floor(mins)} min ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)} h ago`;
  const d = Math.floor(mins / 1440);
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString();
};

export function Dashboard() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [trees, setTrees] = useState<TreeSummary[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [importReport, setImportReport] = useState<{ treeId: string; people: number; relationships: number; skipped: string[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const orgs = me?.organizations ?? [];
  const ownOrg = orgs.find((o) => o.role === 'owner');

  const load = useCallback(() => api<{ trees: TreeSummary[] }>('GET', '/trees').then((d) => setTrees(d.trees)).catch((e) => setError(errorText(e))), []);
  useEffect(() => {
    void load();
  }, [load]);

  const onImport = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error('That file is larger than 24 MB');
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error('That file is not valid JSON. Choose a tree export ending in .json');
      }
      const out = await api<{ treeId: string; people: number; relationships: number; skipped: string[] }>('POST', '/trees/import', { data });
      if (out.skipped.length) setImportReport(out);
      else {
        toast(`Imported ${out.people} people and ${out.relationships} links`);
        navigate(`/tree/${out.treeId}`);
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="min-h-screen">
      <header className="border-b border-sand-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Logo to="/app" />
          <div className="flex items-center gap-3">
            <button className="btn-ghost" onClick={() => setAiOpen(true)}><Sparkles size={15} /> AI settings</button>
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium leading-tight">{me?.user?.name}</p>
              <p className="text-xs leading-tight text-ink-mute">{me?.user?.email}</p>
            </div>
            <Avatar name={me?.user?.name ?? ''} size={36} />
            <button className="btn-ghost !px-2.5" onClick={() => void logout().then(() => navigate('/'))} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-6 py-10">
        {me?.emailEnabled && me.user && !me.user.emailVerified && <VerifyBanner email={me.user.email} />}

        <section>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-forest-600">Welcome back, {me?.user?.name.split(/\s+/)[0]}</p>
              <h1 className="mt-1 text-4xl font-semibold">Your family trees</h1>
            </div>
            {ownOrg && (
              <div className="flex gap-2">
                <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void onImport(e.target.files?.[0])} />
                <button className="btn-secondary" onClick={() => fileRef.current?.click()} disabled={importing}><Upload size={15} /> {importing ? 'Importing…' : 'Import a tree'}</button>
                <button className="btn-primary" onClick={() => setCreating(true)}><Plus size={16} /> New tree</button>
              </div>
            )}
          </div>

          {trees && trees.length > 0 && (
            <dl className="mt-6 grid grid-cols-3 divide-x divide-sand-200 rounded-2xl border border-sand-200 bg-white">
              {[
                { k: 'Trees', v: trees.length },
                { k: 'People recorded', v: trees.reduce((n, t) => n + t.peopleCount, 0) },
                { k: 'Trees shared with you', v: trees.filter((t) => t.role !== 'owner').length },
              ].map((x) => (
                <div key={x.k} className="px-5 py-4">
                  <dt className="text-xs text-ink-mute">{x.k}</dt>
                  <dd className="mt-0.5 font-display text-3xl font-semibold tabular-nums">{x.v}</dd>
                </div>
              ))}
            </dl>
          )}

          <div className="mt-6">
            <ErrorNote>{error}</ErrorNote>
            {!trees && !error && <Spinner />}
            {trees && trees.length === 0 && (
              <div className="card flex flex-col items-center px-6 py-16 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-600"><TreePine size={26} /></span>
                <h2 className="mt-5 text-2xl font-semibold">Start your first tree</h2>
                <p className="mt-2 max-w-md text-sm text-ink-soft">Begin with yourself and add parents, partners and children one card at a time — or bring in a tree you exported from another service.</p>
                <div className="mt-6 flex gap-2">
                  <button className="btn-primary" onClick={() => setCreating(true)}><Plus size={16} /> Create a tree</button>
                  <button className="btn-secondary" onClick={() => fileRef.current?.click()}><Upload size={15} /> Import a file</button>
                </div>
              </div>
            )}
            {trees && trees.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {trees.map((t) => (
                  <Link key={t.id} to={`/tree/${t.id}`} className="card group flex flex-col overflow-hidden transition-all hover:-translate-y-0.5 hover:shadow-pop">
                    <div className="canvas-grid relative h-24 border-b border-sand-200">
                      <svg viewBox="0 0 240 96" className="absolute inset-0 h-full w-full" aria-hidden>
                        <g fill="none" stroke="#C2B59D" strokeWidth="1.5" strokeLinejoin="round"><path d="M120 34V50H66V62M120 50H174V62M120 50V62" /></g>
                        <path d="M108 26H132" stroke="#D9906D" strokeWidth="2" strokeLinecap="round" />
                        {[[84, 16], [132, 16], [48, 62], [102, 62], [156, 62]].map(([x, y], i) => (
                          <rect key={i} x={x} y={y} width="36" height="20" rx="6" fill="#fff" stroke={i === 3 ? '#236650' : '#E8E0D2'} strokeWidth={i === 3 ? 1.6 : 1} />
                        ))}
                      </svg>
                      <span className="absolute right-3 top-3"><RoleBadge role={t.role} /></span>
                    </div>
                    <div className="flex flex-1 flex-col p-5">
                      <h2 className="flex items-start justify-between gap-2 text-xl font-semibold leading-snug group-hover:text-forest-600">
                        {t.name}
                        <ArrowUpRight size={18} className="mt-1 shrink-0 text-ink-mute opacity-0 transition-opacity group-hover:opacity-100" />
                      </h2>
                      <p className="mt-0.5 text-xs text-ink-mute">{t.orgName}</p>
                      <div className="mt-auto flex items-center justify-between pt-5 text-xs text-ink-soft">
                        <span>{t.peopleCount} {t.peopleCount === 1 ? 'person' : 'people'} · {t.memberCount} {t.memberCount === 1 ? 'member' : 'members'}</span>
                        <span className="text-ink-mute">Updated {ago(t.updatedAt)}</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        {orgs.map((o) => <OrgSection key={o.id} org={o} myId={me!.user!.id} onChanged={load} />)}
      </main>

      {aiOpen && <AiSettingsDialog onClose={() => setAiOpen(false)} />}
      {creating && <NewTree defaultName={ownOrg ? `${ownOrg.name.replace(/ family$/i, '')} family tree` : ''} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/tree/${id}`)} />}
      {importReport && (
        <Modal title="Import finished" onClose={() => navigate(`/tree/${importReport.treeId}`)}>
          <p className="text-sm text-ink-soft">Imported {importReport.people} people and {importReport.relationships} links. {importReport.skipped.length} {importReport.skipped.length === 1 ? 'item needs' : 'items need'} a look:</p>
          <ul className="mt-3 max-h-56 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-ink-soft">
            {importReport.skipped.map((s, i) => <li key={i}>{s}</li>)}
          </ul>
          <div className="mt-5 flex justify-end"><button className="btn-primary" onClick={() => navigate(`/tree/${importReport.treeId}`)}>Open the tree</button></div>
        </Modal>
      )}
    </div>
  );
}

function NewTree({ defaultName, onClose, onCreated }: { defaultName: string; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onCreated((await api<{ id: string }>('POST', '/trees', { name })).id);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Modal title="New family tree" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="tree-name">What should we call it?</label>
          <input id="tree-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required onFocus={(e) => e.target.select()} />
          <p className="mt-1 text-xs text-ink-mute">You can rename it any time.</p>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create tree'}</button>
        </div>
      </form>
    </Modal>
  );
}

function OrgSection({ org, myId, onChanged }: { org: Org; myId: string; onChanged: () => unknown }) {
  const toast = useToast();
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const load = useCallback(() => api<{ members: OrgMember[] }>('GET', `/orgs/${org.id}/members`).then((d) => setMembers(d.members)).catch(() => setMembers([])), [org.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const remove = async (m: OrgMember) => {
    try {
      await api('DELETE', `/orgs/${org.id}/members/${m.userId}`);
      toast(`${m.name} was removed from ${org.name}`);
      await load();
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <section>
      <div className="flex items-center gap-3">
        <Users size={18} className="text-ink-soft" />
        <h2 className="text-xl font-semibold">{org.name}</h2>
        <RoleBadge role={org.role} />
      </div>
      <p className="mt-1 text-sm text-ink-soft">{org.role === 'owner' ? 'Everyone you have invited to your trees. Invite more people from the Share button inside a tree.' : 'You were invited to this family space.'}</p>
      <div className="card mt-4 overflow-hidden">
        {!members ? (
          <Spinner />
        ) : (
          <ul className="divide-y divide-sand-200">
            {members.map((m) => (
              <li key={m.userId} className="flex items-center gap-3 px-5 py-3">
                <Avatar name={m.name} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{m.name}{m.userId === myId && <span className="font-normal text-ink-mute"> (you)</span>}</p>
                  <p className="truncate text-xs text-ink-mute">{m.email}</p>
                </div>
                <span className="hidden text-xs text-ink-mute sm:block">{m.treeCount} {m.treeCount === 1 ? 'tree' : 'trees'}</span>
                <RoleBadge role={m.role} />
                {org.role === 'owner' && m.role !== 'owner' && (
                  <button className="rounded-lg p-2 text-ink-mute hover:bg-clay-50 hover:text-clay-600" aria-label={`Remove ${m.name} from ${org.name}`} title="Remove from this family space and all its trees" onClick={() => void remove(m)}><Trash2 size={15} /></button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function VerifyBanner({ email }: { email: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    try {
      await api('POST', '/auth/resend-verification');
      toast(`Confirmation email sent to ${email}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-clay-100 bg-clay-50 px-5 py-3.5" role="status">
      <MailWarning size={18} className="shrink-0 text-clay-600" />
      <p className="flex-1 text-sm text-ink">
        Confirm your email to invite relatives. We sent a link to <strong>{email}</strong>.
      </p>
      <button className="btn-secondary !py-1.5" onClick={() => void resend()} disabled={busy}>{busy ? 'Sending…' : 'Send it again'}</button>
    </div>
  );
}
