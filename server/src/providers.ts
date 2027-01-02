import { HttpError } from './trees.js';

export const PROVIDERS = ['openai', 'anthropic', 'openrouter'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const providerName: Record<Provider, string> = { openai: 'OpenAI', anthropic: 'Anthropic', openrouter: 'OpenRouter' };

/** Which provider a key belongs to, when its prefix says so. */
export function providerOfKey(key: string): Provider | null {
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (/^sk-(proj|svcacct|admin)-/.test(key)) return 'openai';
  return null;
}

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

const BASE: Record<Provider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

const headers = (provider: Provider, key: string): Record<string, string> =>
  provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${key}` };

type ApiErr = { code?: string | number; type?: string };

function failure(provider: Provider, status: number, err?: ApiErr): HttpError {
  const name = providerName[provider];
  // the provider's message can contain part of the key, so only the status and code are logged
  console.error(`${name} error`, status, err?.code ?? err?.type ?? '');
  if (status === 401) return new HttpError(400, `${name} did not accept this key. Check that it is complete and still active.`);
  if (status === 403) return new HttpError(400, `${name} refused this request. Check the key's permissions and spending limit.`);
  if (status === 404) return new HttpError(400, `The chosen model is not available to this ${name} key. Pick another model in AI settings.`);
  if (status === 402 || err?.code === 'insufficient_quota' || err?.type === 'billing_error') return new HttpError(400, `This ${name} account has no credit left. Add credit on the ${name} website.`);
  if (status === 429) return new HttpError(429, `${name} is limiting requests on this key right now. Wait a minute and try again.`);
  if (provider === 'openrouter') return new HttpError(502, 'The chosen model could not answer just now. Try again, or pick another model in AI settings.');
  return new HttpError(502, `${name} could not answer just now. Please try again.`);
}

async function call(provider: Provider, key: string, path: string, doFetch: typeof fetch, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await doFetch(`${BASE[provider]}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers(provider, key), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(body === undefined ? 15_000 : 120_000),
    });
  } catch {
    throw new HttpError(502, `${providerName[provider]} could not be reached. Try again in a moment.`);
  }
  if (!res.ok) throw failure(provider, res.status, ((await res.json().catch(() => ({}))) as { error?: ApiErr }).error);
  const out: any = await res.json();
  if (provider === 'openrouter') {
    // a model that fails after accepting the request is reported inside a normal 200 answer
    const err = out.error ?? out.choices?.[0]?.error;
    if (err) throw failure(provider, Number(err.code) || 502, err);
  }
  return out;
}

const PREFERRED: Record<Provider, string[]> = {
  openai: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-terra'],
  anthropic: ['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6'],
  // the first ones always point to the newest version
  openrouter: ['~anthropic/claude-sonnet-latest', '~openai/gpt-sol-latest', 'anthropic/claude-sonnet-5.6'],
};

interface ModelEntry {
  id: string;
  created?: number;
  supported_parameters?: string[];
  architecture?: { output_modalities?: string[] };
}

/** Text models that support tool calling through the endpoint we use; everything else is hidden. */
function usable(provider: Provider, m: ModelEntry) {
  if (provider === 'anthropic') return m.id.startsWith('claude-');
  if (provider === 'openrouter') {
    const outputs = m.architecture?.output_modalities ?? ['text'];
    return !!m.supported_parameters?.includes('tools') && outputs.length === 1 && outputs[0] === 'text' && !m.id.endsWith(':batch');
  }
  const v = m.id.match(/^gpt-(\d+)/);
  return !!v && Number(v[1]) >= 5 && !/\d{4}-\d{2}-\d{2}|chat|image|audio|realtime|transcribe|tts|search|codex|cyber|rosalind|healthcare/.test(m.id);
}

/** Checks a key against the provider (free of charge) and returns the models it can use. */
export async function listModels(provider: Provider, key: string, doFetch: typeof fetch): Promise<string[]> {
  // OpenRouter's plain /models list is public and would accept any key; /models/user is not
  const path = { openai: '/models', anthropic: '/models?limit=100', openrouter: '/models/user' }[provider];
  const out = (await call(provider, key, path, doFetch)) as { data?: ModelEntry[] };
  const found = (out.data ?? []).filter((m) => usable(provider, m));
  const ids = (provider === 'openrouter' ? found.sort((a, b) => a.id.localeCompare(b.id)) : found.sort((a, b) => (b.created ?? 0) - (a.created ?? 0))).map((m) => m.id);
  const first = PREFERRED[provider].filter((p) => ids.includes(p));
  return [...first, ...ids.filter((i) => !first.includes(i))];
}

/** Broken arguments become an empty object, fail validation and are reported back to the model. */
function parseArgs(json: unknown): Record<string, any> {
  try {
    const v = JSON.parse(String(json || '{}'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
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

  if (provider === 'openrouter') {
    const messages: unknown[] = [{ role: 'system', content: system }, ...opts.messages.map((m) => ({ role: m.role, content: m.content }))];
    return {
      async next() {
        const body = await call('openrouter', key, '/chat/completions', doFetch, {
          model,
          messages,
          max_tokens: 8000,
          ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
        });
        const m = body.choices?.[0]?.message ?? {};
        const calls: ToolCall[] = (m.tool_calls ?? []).map((c: any) => ({ id: c.id, name: c.function?.name, input: parseArgs(c.function?.arguments) }));
        // some models need their own reasoning back together with the tool results
        if (calls.length) messages.push({ role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls, ...(m.reasoning_details ? { reasoning_details: m.reasoning_details } : {}) });
        return { text: typeof m.content === 'string' ? m.content.trim() : '', calls };
      },
      addResults(results) {
        messages.push(...results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content })));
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
        .map((o) => ({ id: o.call_id, name: o.name, input: parseArgs(o.arguments) }));
      if (calls.length) input.push(...output);
      return { text, calls };
    },
    addResults(results) {
      input.push(...results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.isError ? `Error: ${r.content}` : r.content })));
    },
  };
}
