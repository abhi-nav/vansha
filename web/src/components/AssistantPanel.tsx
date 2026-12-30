import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Lightbulb, Settings2, Sparkles, X } from 'lucide-react';
import { api, errorText } from '../api';
import type { Insight, Role } from '../types';
import { AiSettingsDialog, providerName, type AiStatus } from './AiSettings';
import { useToast } from './ui';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
}
interface Props {
  treeId: string;
  treeName: string;
  role: Role;
  /** bumps whenever the tree changes, so suggestions refresh */
  version: number;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onHighlight: (ids: string[]) => void;
}

export function AssistantPanel({ treeId, treeName, role, version, onClose, onChanged, onHighlight }: Props) {
  const toast = useToast();
  const canEdit = role !== 'viewer';
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [settings, setSettings] = useState(false);
  const ai = !!status?.source;
  const loadStatus = useCallback(() => api<AiStatus>('GET', `/trees/${treeId}/assistant`).then(setStatus).catch(() => setStatus(null)), [treeId]);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [insights, setInsights] = useState<Insight[]>([]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ insights: Insight[] }>('GET', `/trees/${treeId}/insights`).then((d) => setInsights(d.insights)).catch(() => setInsights([]));
  }, [treeId, version]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [msgs, busy]);

  const send = async (content: string) => {
    if (!content.trim() || busy) return;
    const next = [...msgs, { role: 'user' as const, content: content.trim() }];
    setMsgs(next);
    setText('');
    setBusy(true);
    try {
      const out = await api<{ reply: string; changed: boolean }>('POST', `/trees/${treeId}/assistant`, { messages: next.slice(-20) });
      setMsgs([...next, { role: 'assistant', content: out.reply }]);
      if (out.changed) await onChanged();
    } catch (e) {
      setMsgs([...next, { role: 'assistant', content: errorText(e) }]);
    } finally {
      setBusy(false);
    }
  };

  const linkSecondParent = async (i: Insight) => {
    if (!i.parentId) return;
    let done = 0;
    for (const childId of i.personIds) {
      try {
        await api('POST', `/trees/${treeId}/relationships`, { type: 'parent_child', person1Id: i.parentId, person2Id: childId });
        done++;
      } catch {
        /* a child may already have two parents; skip it */
      }
    }
    await onChanged();
    toast(`${done} ${done === 1 ? 'child' : 'children'} linked`);
  };

  const starters = ai && canEdit ? ['My father is … and my mother is …', 'What should I add next?', 'How do I share this tree?'] : ['What should I add next?', 'How do I add a relative?', 'How do I share this tree?'];

  return (
    <aside className="animate-pop absolute inset-y-0 left-0 z-20 flex w-full max-w-[380px] flex-col border-r border-sand-200 bg-white shadow-pop" aria-label="Assistant">
      <div className="flex items-center gap-3 border-b border-sand-200 px-5 py-4">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-forest-50 text-forest-600"><Sparkles size={18} /></span>
        <div className="flex-1">
          <h3 className="text-base font-semibold leading-tight">Assistant</h3>
          <p className="text-xs text-ink-mute">{ai ? (canEdit ? 'Describe relatives and I add them' : 'Ask me about this tree') : 'Guide mode · tips and how-to answers'}</p>
        </div>
        <button onClick={() => setSettings(true)} className="rounded-lg p-1.5 text-ink-mute hover:bg-sand-100 hover:text-ink" aria-label="AI settings" title="AI settings"><Settings2 size={18} /></button>
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-mute hover:bg-sand-100 hover:text-ink" aria-label="Close assistant"><X size={18} /></button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {insights.length > 0 && (
          <div className="space-y-2">
            <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wider text-ink-mute">Suggestions</h4>
            {insights.map((i, n) => (
              <div key={n} className="rounded-xl border border-sand-200 p-3">
                <p className="flex items-start gap-2 text-sm font-medium"><Lightbulb size={15} className="mt-0.5 shrink-0 text-clay-500" />{i.title}</p>
                <p className="mt-1 pl-[23px] text-xs text-ink-soft">{i.detail}</p>
                {i.personIds.length > 0 && (
                  <div className="mt-2 flex gap-2 pl-[23px]">
                    <button className="text-xs font-medium text-forest-600 hover:underline" onClick={() => onHighlight(i.personIds)}>Show on tree</button>
                    {i.kind === 'second_parent' && canEdit && (
                      <button className="text-xs font-medium text-forest-600 hover:underline" onClick={() => void linkSecondParent(i)}>Yes, link them</button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {msgs.length === 0 && (
          <div className="space-y-2">
            <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wider text-ink-mute">Try asking</h4>
            {starters.map((s) => (
              <button key={s} onClick={() => (s.includes('…') ? setText(s) : void send(s))} className="block w-full rounded-xl bg-sand-100 px-3 py-2 text-left text-sm text-ink-soft hover:bg-sand-200">{s}</button>
            ))}
            {status && !ai && (
              <div className="rounded-xl border border-forest-100 bg-forest-50 p-3.5">
                <p className="text-sm font-medium text-forest-700">Let AI do the typing</p>
                <p className="mt-1 text-xs text-ink-soft">
                  Add an OpenAI or Anthropic key and you can describe your family in a sentence.{role !== 'owner' && ' The owner has not shared theirs for this tree, but you can use your own.'}
                </p>
                <button className="btn-primary mt-3 !px-3 !py-1.5 !text-xs" onClick={() => setSettings(true)}>Add my key</button>
              </div>
            )}
          </div>
        )}

        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm ${m.role === 'user' ? 'rounded-br-md bg-forest-500 text-white' : 'rounded-bl-md bg-sand-100 text-ink'}`}>{m.content}</div>
          </div>
        ))}
        {busy && <div className="text-xs text-ink-mute" role="status">Thinking…</div>}
        <div ref={end} />
      </div>

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void send(text);
        }}
        className="border-t border-sand-200 p-3"
      >
        <div className="flex items-end gap-2 rounded-xl border border-sand-300 bg-white p-1.5 focus-within:border-forest-400 focus-within:ring-2 focus-within:ring-forest-100">
          <textarea
            className="max-h-32 min-h-[38px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-ink-mute focus-visible:ring-0 focus-visible:ring-offset-0"
            rows={1}
            placeholder={ai && canEdit ? 'e.g. Add my grandmother Uma, born 1938' : 'Ask a question'}
            value={text}
            maxLength={4000}
            aria-label="Message the assistant"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(text);
              }
            }}
          />
          <button className="btn-primary !rounded-lg !p-2" disabled={busy || !text.trim()} aria-label="Send"><ArrowUp size={16} /></button>
        </div>
        {status?.provider && (
          <p className="mt-1.5 px-1 text-[11px] text-ink-mute">
            {status.source === 'own' ? 'Using your' : 'Using the owner’s'} {providerName[status.provider]} key. Names, dates and links in this tree are sent to {providerName[status.provider]}.
          </p>
        )}
      </form>
      {settings && <AiSettingsDialog onClose={() => setSettings(false)} onChanged={() => void loadStatus()} owned={role === 'owner' ? { treeId, treeName } : undefined} />}
    </aside>
  );
}
