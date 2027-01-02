import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleDot, Download, ListTree, Network, Table2, History, LogOut, MoreHorizontal, Search, Share2, Sparkles, Trash2, UserPlus, X } from 'lucide-react';
import { api, errorText } from '../api';
import { useAuth } from '../auth';
import { kinOf } from '../lib/family';
import { emptyDraft, fullName, type Person, type PersonDraft, type RelationKind, type TreeData } from '../types';
import { AiSettingsDialog } from '../components/AiSettings';
import { AssistantPanel } from '../components/AssistantPanel';
import { ListView } from '../components/ListView';
import { OutlineView } from '../components/OutlineView';
import { PersonForm } from '../components/PersonForm';
import { PersonPanel } from '../components/PersonPanel';
import { ShareDialog } from '../components/ShareDialog';
import { TreeCanvas, type CanvasHandle } from '../components/TreeCanvas';
import { Logo, Modal, RoleBadge, Spinner, useToast } from '../components/ui';

type Dialog = { kind: 'first' } | { kind: 'relative'; relation: RelationKind; to: Person } | { kind: 'edit'; person: Person } | { kind: 'share' } | { kind: 'ai' } | { kind: 'activity' } | { kind: 'delete' } | null;

const VIEWS = [
  { id: 'tree', label: 'Tree', icon: Network, turn: '', hint: 'Oldest generation at the top' },
  { id: 'sideways', label: 'Sideways', icon: Network, turn: '-rotate-90', hint: 'Oldest generation on the left' },
  { id: 'circle', label: 'Circle', icon: CircleDot, turn: '', hint: 'Oldest couple in the middle' },
  { id: 'outline', label: 'Outline', icon: ListTree, turn: '', hint: 'Foldable list of families' },
  { id: 'list', label: 'List', icon: Table2, turn: '', hint: 'Sortable table of everyone' },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];

const relationTitle: Record<RelationKind, string> = { parent: 'a parent', partner: 'a partner', child: 'a child', sibling: 'a sibling' };

export function TreePage({ isPublic = false }: { isPublic?: boolean }) {
  const { treeId = '', token = '' } = useParams();
  const { me } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const canvas = useRef<CanvasHandle>(null);
  const [data, setData] = useState<TreeData | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [assistant, setAssistant] = useState(false);
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [searching, setSearching] = useState(false); // the search row on phones

  // the view is part of the address, so a link or a refresh opens the same one
  const [params, setParams] = useSearchParams();
  const view: ViewId = VIEWS.find((v) => v.id === params.get('view'))?.id ?? 'tree';
  const setView = (id: ViewId) => setParams(id === 'tree' ? {} : { view: id }, { replace: true });

  const url = isPublic ? `/public/${token}` : `/trees/${treeId}`;
  const reload = useCallback(async () => {
    try {
      setData(await api<TreeData>('GET', url));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }, [url]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    if (data) document.title = `${data.tree.name} · Vansha`;
    return () => {
      document.title = 'Vansha — your family tree, built together';
    };
  }, [data]);

  const role = data?.role ?? 'viewer';
  const canEdit = !isPublic && role !== 'viewer';
  const selected = useMemo(() => data?.people.find((p) => p.id === selectedId) ?? null, [data, selectedId]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !data) return [];
    return data.people.filter((p) => fullName(p).toLowerCase().includes(q)).slice(0, 8);
  }, [query, data]);

  // on a phone the details open as a sheet over the lower part of the tree
  const phone = () => window.matchMedia('(max-width: 639px)').matches;
  const goTo = (id: string) => {
    setSelectedId(id);
    setQuery('');
    setSearching(false);
    // wait a frame so a freshly added card has a position
    requestAnimationFrame(() => canvas.current?.centerOn(id, { upper: phone() }));
  };
  const pick = (id: string | null) => {
    setSelectedId(id);
    // keep the tapped card in view above the sheet
    if (id && phone()) requestAnimationFrame(() => canvas.current?.centerOn(id, { upper: true, keepZoom: true }));
  };
  const hits = query.trim() ? (
    <ul className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-sand-200 bg-white py-1 shadow-pop sm:left-auto sm:w-72">
      {matches.length === 0 && <li className="px-3 py-2 text-sm text-ink-mute">No one by that name</li>}
      {matches.map((p) => (
        <li key={p.id}><button className="block w-full truncate px-3 py-2.5 text-left text-sm hover:bg-sand-100 sm:py-2" onClick={() => goTo(p.id)}>{fullName(p)}</button></li>
      ))}
    </ul>
  ) : null;

  if (error && !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <Logo />
        <h1 className="text-2xl font-semibold">{isPublic ? 'This shared link is not active' : 'We could not open this tree'}</h1>
        <p className="text-sm text-ink-soft">{error}</p>
        <Link to={me?.user ? '/app' : '/'} className="btn-primary">{me?.user ? 'Back to my trees' : 'Go to the start'}</Link>
      </div>
    );
  }
  if (!data) return <Spinner label="Opening the tree" />;

  const submitPerson = async (draft: PersonDraft, otherParentId?: string) => {
    if (dialog?.kind === 'edit') {
      await api('PATCH', `/trees/${treeId}/people/${dialog.person.id}`, draft);
      await reload();
      toast('Saved');
    } else {
      const relation = dialog?.kind === 'relative' ? { type: dialog.relation, toPersonId: dialog.to.id, ...(dialog.relation === 'child' && otherParentId ? { otherParentId } : {}) } : undefined;
      const out = await api<{ person: Person }>('POST', `/trees/${treeId}/people`, { person: draft, relation });
      await reload();
      toast(`${fullName(out.person)} added`);
      goTo(out.person.id);
    }
    setDialog(null);
  };

  const rename = async () => {
    const name = renaming?.trim();
    setRenaming(null);
    if (!name || name === data.tree.name) return;
    try {
      await api('PATCH', `/trees/${treeId}`, { name });
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const relativeDraft = (relation: RelationKind, to: Person): PersonDraft => ({ ...emptyDraft, lastName: relation === 'partner' ? '' : to.lastName });

  return (
    <div className="app-screen flex flex-col">
      <header className="z-30 flex items-center gap-1.5 border-b border-sand-200 bg-white px-2 py-2 sm:gap-3 sm:px-4 sm:py-2.5">
        {isPublic ? (
          <Logo />
        ) : (
          <Link to="/app" className="btn-ghost !px-2.5" aria-label="Back to my trees"><ArrowLeft size={18} /></Link>
        )}
        <div className="min-w-0 flex-1">
          {renaming !== null ? (
            <input
              className="input !py-1 font-display !text-lg font-semibold"
              value={renaming}
              autoFocus
              maxLength={120}
              aria-label="Tree name"
              onChange={(e) => setRenaming(e.target.value)}
              onBlur={() => void rename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void rename();
                if (e.key === 'Escape') setRenaming(null);
              }}
            />
          ) : (
            <div className="flex items-center gap-2.5">
              <h1 className={`truncate text-lg font-semibold leading-tight ${canEdit ? 'cursor-text rounded px-1 hover:bg-sand-100' : ''}`} title={canEdit ? 'Click to rename' : undefined} onClick={() => canEdit && setRenaming(data.tree.name)}>
                {data.tree.name}
              </h1>
              {!isPublic && <span className="hidden shrink-0 sm:inline-flex"><RoleBadge role={role} /></span>}
              <span className="hidden truncate text-xs text-ink-mute md:block">{data.tree.orgName} · {data.people.length} {data.people.length === 1 ? 'person' : 'people'}</span>
            </div>
          )}
        </div>

        <div className="relative hidden sm:block">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-mute" />
          <input className="input w-56 !pl-9" placeholder="Find a person" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a person" onKeyDown={(e) => e.key === 'Enter' && matches[0] && goTo(matches[0].id)} />
          {hits}
        </div>
        {data.people.length > 0 && (
          <button className={`btn-ghost !px-2.5 sm:hidden ${searching ? '!bg-sand-100 !text-ink' : ''}`} onClick={() => { setSearching((s) => !s); setQuery(''); }} aria-label="Find a person" aria-expanded={searching}><Search size={18} /></button>
        )}

        {isPublic ? (
          <Link to="/signup" className="btn-primary">Build your own tree</Link>
        ) : (
          <>
            <button className={`btn-secondary ${assistant ? '!border-forest-400 !bg-forest-50 !text-forest-700' : ''}`} onClick={() => setAssistant((a) => !a)} aria-pressed={assistant}><Sparkles size={15} /> <span className="hidden md:inline">Assistant</span></button>
            <button className="btn-primary" onClick={() => setDialog({ kind: 'share' })}><Share2 size={15} /> <span className="hidden md:inline">{role === 'owner' ? 'Share' : 'Members'}</span></button>
            <div className="relative">
              <button className="btn-ghost !px-2.5" onClick={() => setMenu((m) => !m)} aria-label="More actions" aria-expanded={menu}><MoreHorizontal size={18} /></button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 top-full z-40 mt-1 w-52 overflow-hidden rounded-xl border border-sand-200 bg-white py-1 text-sm shadow-pop" onClick={() => setMenu(false)}>
                    <a className="flex items-center gap-2.5 px-3 py-2 hover:bg-sand-100" href={`/api/trees/${treeId}/export`}><Download size={15} /> Export as file</a>
                    <button className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-sand-100" onClick={() => setDialog({ kind: 'ai' })}><Sparkles size={15} /> AI settings</button>
                    <button className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-sand-100" onClick={() => setDialog({ kind: 'activity' })}><History size={15} /> Recent changes</button>
                    {role === 'owner' ? (
                      <button className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-clay-600 hover:bg-clay-50" onClick={() => setDialog({ kind: 'delete' })}><Trash2 size={15} /> Delete tree</button>
                    ) : (
                      <button
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-clay-600 hover:bg-clay-50"
                        onClick={() => void api('DELETE', `/trees/${treeId}/members/${me!.user!.id}`).then(() => navigate('/app')).catch((e) => toast(errorText(e), 'error'))}
                      >
                        <LogOut size={15} /> Leave this tree
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </header>

      {searching && (
        <div className="relative z-30 border-b border-sand-200 bg-white px-3 py-2 sm:hidden">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-mute" />
            <input className="input !pl-9 !pr-10" placeholder="Find a person" value={query} autoFocus onChange={(e) => setQuery(e.target.value)} aria-label="Find a person" enterKeyHint="search" onKeyDown={(e) => e.key === 'Enter' && matches[0] && goTo(matches[0].id)} />
            <button className="absolute right-1 top-1/2 -translate-y-1/2 rounded-lg p-2 text-ink-mute" onClick={() => { setSearching(false); setQuery(''); }} aria-label="Close search"><X size={16} /></button>
            {hits}
          </div>
        </div>
      )}

      {data.people.length > 0 && (
        <div className="z-20 flex items-center justify-between gap-2 border-b border-sand-200 bg-white px-2 py-1.5 sm:gap-3 sm:px-4">
          <div className="flex gap-0.5 rounded-lg bg-sand-100 p-0.5" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} onClick={() => setView(v.id)} aria-pressed={view === v.id} aria-label={v.label} title={v.hint} className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors sm:px-2.5 sm:py-1.5 ${view === v.id ? 'bg-white text-ink shadow-card' : 'text-ink-soft hover:text-ink'}`}>
                <v.icon size={14} className={v.turn} /> <span className="hidden sm:inline">{v.label}</span>
              </button>
            ))}
          </div>
          {canEdit && <button className="btn-ghost shrink-0 !px-2.5 !py-2 !text-xs sm:!px-3 sm:!py-1.5" onClick={() => setDialog({ kind: 'first' })}><UserPlus size={14} /> Add<span className="hidden min-[400px]:inline"> a person</span></button>}
        </div>
      )}

      <div className="relative flex-1 overflow-hidden">
        {view === 'outline' ? (
          <OutlineView people={data.people} relationships={data.relationships} selectedId={selectedId} highlightIds={highlight} onSelect={pick} />
        ) : view === 'list' ? (
          <ListView people={data.people} relationships={data.relationships} selectedId={selectedId} highlightIds={highlight} onSelect={setSelectedId} />
        ) : (
          <TreeCanvas key={view} mode={view} ref={canvas} people={data.people} relationships={data.relationships} selectedId={selectedId} highlightIds={highlight} onSelect={pick} />
        )}

        {data.people.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="card pointer-events-auto max-w-md p-8 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-600"><UserPlus size={26} /></span>
              <h2 className="mt-5 text-2xl font-semibold">{canEdit ? 'Start with yourself' : 'Nobody here yet'}</h2>
              <p className="mt-2 text-sm text-ink-soft">{canEdit ? 'Add one person, then grow the tree from their card: parents above, partner beside, children below.' : 'The owner has not added anyone to this tree yet.'}</p>
              {canEdit && (
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <button className="btn-primary" onClick={() => setDialog({ kind: 'first' })}><UserPlus size={16} /> Add the first person</button>
                  <button className="btn-secondary" onClick={() => setAssistant(true)}><Sparkles size={15} /> Ask the assistant</button>
                </div>
              )}
            </div>
          </div>
        )}

        {highlight.size > 0 && (
          <div className="absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 rounded-full border border-clay-100 bg-white py-1.5 pl-4 pr-2 text-sm shadow-card">
            {highlight.size} highlighted
            <button className="rounded-full p-1 text-ink-mute hover:bg-sand-100" onClick={() => setHighlight(new Set())} aria-label="Clear highlight"><X size={14} /></button>
          </div>
        )}

        {assistant && !isPublic && (
          <AssistantPanel
            treeId={treeId}
            treeName={data.tree.name}
            role={role}
            version={version}
            onClose={() => setAssistant(false)}
            onChanged={reload}
            onHighlight={(ids) => {
              setHighlight(new Set(ids));
              if (ids[0]) requestAnimationFrame(() => canvas.current?.centerOn(ids[0]));
            }}
          />
        )}
        {selected && (
          <PersonPanel
            treeId={treeId}
            person={selected}
            people={data.people}
            relationships={data.relationships}
            canEdit={canEdit}
            onClose={() => setSelectedId(null)}
            onSelect={goTo}
            onAddRelative={(relation) => setDialog({ kind: 'relative', relation, to: selected })}
            onEdit={() => setDialog({ kind: 'edit', person: selected })}
            onChanged={reload}
          />
        )}
      </div>

      {dialog?.kind === 'first' && (
        <Modal title={data.people.length ? 'Add a person' : 'Add the first person'} onClose={() => setDialog(null)}>
          {data.people.length > 0 && <p className="mb-4 text-sm text-ink-soft">This adds someone without a link. To add a relative of someone, click their card instead.</p>}
          <PersonForm initial={emptyDraft} submitLabel="Add to tree" onSubmit={submitPerson} onCancel={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'relative' && (
        <Modal title={`Add ${relationTitle[dialog.relation]} of ${dialog.to.firstName}`} onClose={() => setDialog(null)}>
          <PersonForm
            initial={relativeDraft(dialog.relation, dialog.to)}
            submitLabel="Add to tree"
            otherParentChoices={dialog.relation === 'child' ? kinOf(dialog.to.id, data.people, data.relationships).partners.map((k) => k.person) : undefined}
            onSubmit={submitPerson}
            onCancel={() => setDialog(null)}
          />
        </Modal>
      )}
      {dialog?.kind === 'edit' && (
        <Modal title={`Edit ${fullName(dialog.person)}`} onClose={() => setDialog(null)}>
          <PersonForm initial={dialog.person} submitLabel="Save changes" onSubmit={submitPerson} onCancel={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'share' && <ShareDialog treeId={treeId} treeName={data.tree.name} orgName={data.tree.orgName} role={role} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'ai' && <AiSettingsDialog onClose={() => setDialog(null)} onChanged={() => void reload()} owned={role === 'owner' ? { treeId, treeName: data.tree.name } : undefined} />}
      {dialog?.kind === 'activity' && <ActivityDialog treeId={treeId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && (
        <Modal title="Delete this tree?" onClose={() => setDialog(null)}>
          <p className="text-sm text-ink-soft">
            “{data.tree.name}” and all {data.people.length} people in it will be removed for everyone it is shared with. This cannot be undone. Export a copy first if you might want it back.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setDialog(null)}>Keep the tree</button>
            <button className="btn-danger" onClick={() => void api('DELETE', `/trees/${treeId}`).then(() => navigate('/app')).catch((e) => toast(errorText(e), 'error'))}>Delete forever</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ActivityDialog({ treeId, onClose }: { treeId: string; onClose: () => void }) {
  const [rows, setRows] = useState<{ id: number; action: string; detail: string; at: string; userName: string | null }[] | null>(null);
  useEffect(() => {
    api<{ activity: typeof rows }>('GET', `/trees/${treeId}/activity`).then((d) => setRows(d.activity ?? [])).catch(() => setRows([]));
  }, [treeId]);
  return (
    <Modal title="Recent changes" onClose={onClose}>
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-soft">Nothing yet.</p>
      ) : (
        <ul className="max-h-[60vh] space-y-3 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="text-sm">
              <span className="font-medium">{r.userName ?? 'Someone'}</span> {r.action}
              {r.detail && <span className="text-ink-soft"> — {r.detail}</span>}
              <span className="block text-xs text-ink-mute">{new Date(r.at).toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
