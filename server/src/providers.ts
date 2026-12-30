import { HttpError } from './trees.js';

export type Provider = 'openai' | 'anthropic';
export const PROVIDERS: Provider[] = ['openai', 'anthropic'];
export const providerName: Record<Provider, string> = { openai: 'OpenAI', anthropic: 'Anthropic' };

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, any>;
}
export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}
export interface Turn {
  text: string;
  calls: ToolCall[];
}
/** One conversation with a model. `next` sends what has been said so far and returns the reply. */
export interface Conversation {
  next(): Promise<Turn>;
  addResults(results: ToolResult[]): void;
}

const ANTHROPIC = 'https://api.anthropic.com/v1';
const OPENAI = 'https://api.openai.com/v1';

const headers = (provider: Provider, key: string): Record<string, string> =>
  provider === 'openai' ? { authorization: `Bearer ${key}` } : { 'x-api-key': key, 'anthropic-version': '2023-06-01' };

async function call(provider: Provider, key: string, path: string, doFetch: typeof fetch, body?: unknown): Promise<any> {
  const name = providerName[provider];
  let res: Response;
  try {
    res = await doFetch(`${provider === 'openai' ? OPENAI : ANTHROPIC}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers(provider, key), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(body === undefined ? 15_000 : 120_000),
    });
  } catch {
    throw new HttpError(502, `${name} could not be reached. Try again in a moment.`);
  }
  if (res.ok) return res.json();
  const err = ((await res.json().catch(() => ({}))) as { error?: { code?: string; type?: string } }).error;
  // the provider's message can contain part of the key, so only the status and code are logged
  console.error(`${name} error`, res.status, err?.code ?? err?.type ?? '');
  if (res.status === 401) throw new HttpError(400, `${name} did not accept this key. Check that it is complete and still active.`);
  if (res.status === 403) throw new HttpError(400, `This ${name} key is not allowed to do that. Check the key's permissions.`);
  if (res.status === 404) throw new HttpError(400, `The chosen model is not available to this ${name} key. Pick another model in AI settings.`);
  if (res.status === 402 || err?.code === 'insufficient_quota' || err?.type === 'billing_error') throw new HttpError(400, `This ${name} account has no credit left. Add credit in the ${name} console.`);
  if (res.status === 429) throw new HttpError(429, `${name} is limiting requests on this key right now. Wait a minute and try again.`);
  throw new HttpError(502, `${name} could not answer just now. Please try again.`);
}

const PREFERRED: Record<Provider, string[]> = {
  openai: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-terra'],
  anthropic: ['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6'],
};

/** Text models that support tool calling through the endpoint we use; everything else is hidden. */
function usable(provider: Provider, id: string) {
  if (provider === 'anthropic') return id.startsWith('claude-');
  const m = id.match(/^gpt-(\d+)/);
  return !!m && Number(m[1]) >= 5 && !/\d{4}-\d{2}-\d{2}|chat|image|audio|realtime|transcribe|tts|search|codex|cyber|rosalind|healthcare/.test(id);
}

/** Checks a key against the provider (free of charge) and returns the models it can use. */
export async function listModels(provider: Provider, key: string, doFetch: typeof fetch): Promise<string[]> {
  const out = (await call(provider, key, provider === 'anthropic' ? '/models?limit=100' : '/models', doFetch)) as { data?: { id: string; created?: number }[] };
  const ids = (out.data ?? []).filter((m) => usable(provider, m.id)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => m.id);
  const first = PREFERRED[provider].filter((p) => ids.includes(p));
  return [...first, ...ids.filter((i) => !first.includes(i))];
}

export function startConversation(
  provider: Provider,
  opts: { key: string; model: string; system: string; tools: ToolDef[]; messages: { role: 'user' | 'assistant'; content: string }[]; doFetch: typeof fetch },
): Conversation {
  const { key, model, system, tools, doFetch } = opts;

  if (provider === 'anthropic') {
    const messages: unknown[] = opts.messages.map((m) => ({ role: m.role, content: m.content }));
    return {
      async next() {
        const body = await call('anthropic', key, '/messages', doFetch, { model, max_tokens: 8000, system, messages, ...(tools.length ? { tools } : {}) });
        const content = body.content as any[];
        const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        const calls = body.stop_reason === 'tool_use' ? content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input ?? {} })) : [];
        if (calls.length) messages.push({ role: 'assistant', content });
        return { text, calls };
      },
      addResults(results) {
        messages.push({ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })) });
      },
    };
  }

  // OpenAI: the Responses API, since the newer models only support tools there. Nothing is stored
  // on OpenAI's side, so every output item (reasoning included) is passed back between tool calls.
  const input: unknown[] = opts.messages.map((m) => ({ role: m.role, content: m.content }));
  return {
    async next() {
      const body = await call('openai', key, '/responses', doFetch, {
        model,
        instructions: system,
        input,
        store: false,
        // strict mode would force every optional field to be filled in
        ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false })) } : {}),
      });
      const output = (body.output ?? []) as any[];
      const text = output
        .filter((o) => o.type === 'message')
        .flatMap((o) => o.content ?? [])
        .map((c: any) => (c.type === 'output_text' ? c.text : c.type === 'refusal' ? c.refusal : ''))
        .join('\n')
        .trim();
      const calls = output
        .filter((o) => o.type === 'function_call')
        .map((o) => {
          let parsed: Record<string, any> = {};
          try {
            parsed = JSON.parse(o.arguments || '{}');
          } catch {
            /* invalid arguments fail validation below and are reported back to the model */
          }
          return { id: o.call_id, name: o.name, input: parsed };
        });
      if (calls.length) input.push(...output);
      return { text, calls };
    },
    addResults(results) {
      input.push(...results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.isError ? `Error: ${r.content}` : r.content })));
    },
  };
}
