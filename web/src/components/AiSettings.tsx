import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import { api, errorText } from '../api';
import { ErrorNote, Modal, Spinner, useToast } from './ui';

export type Provider = 'openai' | 'anthropic' | 'openrouter';
export const providerName: Record<Provider, string> = { openai: 'OpenAI', anthropic: 'Anthropic', openrouter: 'OpenRouter' };
interface SavedKey {
  provider: Provider;
  model: string;
  last4: string;
}
/** what the assistant can do for this person in this tree */
export interface AiStatus {
  source: 'own' | 'owner' | null;
  provider: Provider | null;
  model: string | null;
  shared: boolean;
}

const about: Record<Provider, { maker: string; url: string; hint: string }> = {
  openai: { maker: 'GPT models', url: 'https://platform.openai.com/api-keys', hint: 'sk-…' },
  anthropic: { maker: 'Claude models', url: 'https://platform.claude.com/settings/keys', hint: 'sk-ant-…' },
  openrouter: { maker: 'Many makers, one key', url: 'https://openrouter.ai/settings/keys', hint: 'sk-or-…' },
};
const prefixes: [RegExp, Provider][] = [[/^sk-or-/, 'openrouter'], [/^sk-ant-/, 'anthropic'], [/^sk-(proj|svcacct)-/, 'openai']];

/** who receives the family's data, in words */
export const sentTo = (p: Provider) => (p === 'openrouter' ? 'OpenRouter, which passes them to the maker of the chosen model' : providerName[p]);

export function AiSettingsDialog({ onClose, onChanged, owned }: { onClose: () => void; onChanged?: () => void; owned?: { treeId: string; treeName: string } }) {
  const toast = useToast();
  const [key, setKey] = useState<SavedKey | null | undefined>(undefined);
  const [models, setModels] = useState<string[]>([]);
  const [replacing, setReplacing] = useState(false);
  const [provider, setProvider] = useState<Provider>('openai');
  const [value, setValue] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ key: SavedKey | null }>('GET', '/ai/key')
      .then(({ key }) => {
        setKey(key);
        if (key) return api<{ models: string[] }>('GET', '/ai/models').then((d) => setModels(d.models));
      })
      .catch((e) => {
        setKey((k) => k ?? null);
        setError(errorText(e));
      });
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const out = await api<{ key: SavedKey; models: string[] }>('PUT', '/ai/key', { provider, apiKey: value });
      setKey(out.key);
      setModels(out.models);
      setValue('');
      setFilter('');
      setReplacing(false);
      toast(`${providerName[provider]} key works and is saved`);
      onChanged?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const pickModel = async (model: string) => {
    try {
      setKey((await api<{ key: SavedKey }>('PATCH', '/ai/key', { model })).key);
      onChanged?.();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const remove = async () => {
    try {
      await api('DELETE', '/ai/key');
      setKey(null);
      setModels([]);
      toast('AI key removed');
      onChanged?.();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Modal title="AI settings" onClose={onClose}>
      {key === undefined ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          {key && !replacing ? (
            <>
              <div className="flex items-center gap-3 rounded-xl border border-sand-200 p-3.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-600"><KeyRound size={17} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{providerName[key.provider]} key ending in {key.last4}</p>
                  <p className="text-xs text-ink-mute">Used for you in every tree you can open</p>
                </div>
              </div>
              <div>
                <label className="label" htmlFor="ai-model">Model</label>
                {models.length > 25 && (
                  <input className="input mb-2" type="search" placeholder={`Search ${models.length} models, e.g. gemini or free`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search models" />
                )}
                <select id="ai-model" className="input" value={key.model} onChange={(e) => void pickModel(e.target.value)}>
                  {[...new Set([key.model, ...models.filter((m) => filter.toLowerCase().split(/\s+/).every((w) => m.toLowerCase().includes(w)))])].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                {key.provider === 'openrouter' && (
                  <p className="mt-1.5 text-xs text-ink-mute">
                    Prices differ a lot between models. <a className="font-medium text-forest-600 hover:underline" href="https://openrouter.ai/models?supported_parameters=tools" target="_blank" rel="noreferrer">Compare them on OpenRouter</a>
                  </p>
                )}
              </div>
              {owned && <AiShareToggle treeId={owned.treeId} treeName={owned.treeName} onChanged={onChanged} />}
              <ErrorNote>{error}</ErrorNote>
              <div className="flex justify-between gap-2">
                <button className="btn-ghost !text-clay-600 hover:!bg-clay-50" onClick={() => void remove()}>Remove key</button>
                <button className="btn-secondary" onClick={() => { setError(''); setProvider(key.provider); setReplacing(true); }}>Use another key</button>
              </div>
            </>
          ) : (
            <form onSubmit={save} className="space-y-4">
              <p className="text-sm text-ink-soft">With your own key the assistant can answer freely and add people from a sentence. The provider bills your account for what you use.</p>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="AI provider">
                {(Object.keys(about) as Provider[]).map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={provider === p} onClick={() => setProvider(p)} className={`rounded-xl border p-3 text-left ${provider === p ? 'border-forest-500 bg-forest-50 ring-1 ring-forest-500' : 'border-sand-300 hover:bg-sand-100'}`}>
                    <span className="block text-sm font-semibold">{providerName[p]}</span>
                    <span className="block text-xs text-ink-mute">{about[p].maker}</span>
                  </button>
                ))}
              </div>
              <div>
                <label className="label" htmlFor="ai-key">{providerName[provider]} API key</label>
                <input id="ai-key" className="input font-mono" type="password" autoComplete="off" spellCheck={false} placeholder={about[provider].hint} value={value} onChange={(e) => {
                    const v = e.target.value.trim();
                    setValue(v);
                    // most keys say where they come from
                    const found = prefixes.find(([re]) => re.test(v));
                    if (found) setProvider(found[1]);
                  }}
                />
                <a className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-forest-600 hover:underline" href={about[provider].url} target="_blank" rel="noreferrer">Get a key from {providerName[provider]} <ExternalLink size={11} /></a>
              </div>
              <ErrorNote>{error}</ErrorNote>
              <p className="text-xs text-ink-mute">Stored encrypted and never shown again, to you or anyone else. When you use the assistant, names, dates and links in the open tree are sent to {sentTo(provider)}.</p>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost" onClick={() => (key ? (setReplacing(false), setError('')) : onClose())}>Cancel</button>
                <button className="btn-primary" disabled={busy || !value.trim()}>{busy ? 'Checking the key…' : 'Check and save'}</button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Owner only: may members of this tree use the assistant with the owner's key? */
export function AiShareToggle({ treeId, treeName, onChanged, onNeedKey }: { treeId: string; treeName: string; onChanged?: () => void; onNeedKey?: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const load = useCallback(() => api<AiStatus>('GET', `/trees/${treeId}/assistant`).then(setStatus).catch(() => setStatus(null)), [treeId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!status) return null;
  const hasKey = status.source === 'own';
  const flip = async () => {
    try {
      await api('POST', `/trees/${treeId}/ai-sharing`, { enabled: !status.shared });
      await load();
      onChanged?.();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <div className="flex items-start gap-3 rounded-xl border border-sand-200 p-4">
      <div className="flex-1">
        <p className="text-sm font-medium">Let members use my AI key</p>
        <p className="mt-0.5 text-xs text-ink-mute">
          {hasKey ? (
            <>Editors and viewers of “{treeName}” can use the assistant and you pay for it. They never see the key. When this is off, they can add their own key.</>
          ) : (
            <>You have no AI key yet, so members need their own. {onNeedKey && <button type="button" className="font-medium text-forest-600 hover:underline" onClick={onNeedKey}>Add a key</button>}</>
          )}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={status.shared}
        aria-label="Let members use my AI key"
        disabled={!hasKey}
        onClick={() => void flip()}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${status.shared ? 'bg-forest-500' : 'bg-sand-300'}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${status.shared ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}
