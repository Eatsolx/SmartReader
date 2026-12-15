import { Channel, invoke } from '@tauri-apps/api/core';
import { uid, type Conversation, type Message, type Provider } from './types';
import { textOf } from './protocol';

type Model = { id: string; provider: string; name: string; vision: boolean };
type Entry = {
  id: string;
  type: string;
  text: string;
  summary?: string;
  status?: string;
  error?: string;
  outcome?: string;
  finish?: string;
};
type Snapshot = { messages: Entry[]; next?: string };
type Action = { type: string; [key: string]: unknown };
function request<T>(id: string, action: Action, notify?: () => void) {
  const events = new Channel<void>();
  if (notify) events.onmessage = notify;
  return invoke<T>('opencode', { id, action, events });
}
export async function discover() {
  const { models, version } = await request<{ models: Model[]; version: string }>('', { type: 'models' });
  if (!models.length) throw Error('OpenCode 尚未启用模型。');
  const providers = models.map((m): Provider => ({
    id: `oc:${m.provider}:${m.id}`,
    name: `OpenCode · ${m.provider}`,
    openCode: m.provider,
    baseUrl: `OpenCode / ${m.provider}`,
    model: m.id,
    vision: m.vision,
    hasKey: false,
    auth: '',
    protocol: 'openai',
    contextChars: 96000,
  }));
  return { providers, version };
}
const model = (p: Provider) => ({ id: p.model, providerID: p.openCode });
export async function editRemote(c: Conversation) {
  if (c.remote) await request(c.remote, { type: 'edit', archived: !!c.archived, title: c.title });
}
export async function deleteRemote(c: Conversation) {
  if (c.remote) await request(c.remote, { type: 'delete' });
}
export async function forkRemote(source: Conversation, branch: Conversation, through: number) {
  // Tool calls can sit between a question and its final response. For a
  // question boundary, start a fresh session with the exact visible prefix.
  if (!source.remote || through < 0 || source.messages[through].role === 'user') return;
  const next = source.messages[through + 1];
  const before =
    next?.remoteId ?? (next?.role === 'user' ? source.messages[through + 2]?.request : undefined);
  // A legacy prefix or an interrupted reply may not have a server boundary.
  if (!source.messages[through].remoteId || (!before && through < source.messages.length - 1)) return;
  branch.remote = await request<string>(source.remote, { type: 'fork', before, title: branch.title });
}
export function interrupt(id: string) {
  return request(id, { type: 'interrupt' });
}
export class Disconnected extends Error {
  constructor() {
    super('与 OpenCode 的连接已断开，请重连以恢复回复。');
  }
}

// Page backwards only to the submitted ID. An older idle event must never
// complete the next turn, even when both arrive in the same snapshot.
export async function readTurn(session: string, anchor: string) {
  const entries: Entry[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  const cursors = new Set<string>();
  do {
    const page: Snapshot = await request(session, { type: 'messages', cursor });
    for (const m of page.messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      entries.unshift(m);
      if (m.id === anchor) return entries;
    }
    cursor = page.next;
    if (cursor && cursors.has(cursor)) break;
    if (cursor) cursors.add(cursor);
  } while (cursor && entries.length < 500);
  return [];
}
export async function follow(
  session: string,
  anchor: string,
  signal: AbortSignal,
  change: (text: string, id: string) => void,
  compact = false,
) {
  let ended = false,
    wake = () => {},
    failures = 0,
    missing = 0;
  let lastText = '';
  async function watch() {
    while (!ended && !signal.aborted) {
      try {
        await request(session, { type: 'watch' }, () => wake());
      } catch {
        /* Refresh below checks availability. */
      }
      wake();
      if (!ended) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  void watch();
  const deadline = Date.now() + 600000;
  try {
    while (!signal.aborted && Date.now() < deadline) {
      try {
        const turn = await readTurn(session, anchor);
        signal.throwIfAborted();
        failures = 0;
        // A crash can leave a checkpoint just before POST. Never resubmit it.
        if (!turn.length) {
          if (++missing >= 6) throw Error('OpenCode 未收到这条消息，请核对后重试。');
        } else missing = 0;
        const reply = turn.findLast((e) => e.type === (compact ? 'compaction' : 'assistant'));
        const idle = turn.find((e) => e.type === 'idle');
        if (!compact && reply?.text && reply.text !== lastText) {
          lastText = reply.text;
          change(reply.text, reply.id);
        }
        if (idle?.outcome === 'interrupted') throw Error('OpenCode 会话已停止。');
        if (idle?.outcome === 'failed' || reply?.status === 'failed' || reply?.finish === 'error')
          throw Error(idle?.error || reply?.error || 'OpenCode 生成失败。');
        if (compact && reply?.status === 'completed') return reply.summary ?? '已压缩';
        if (idle) {
          if (!reply?.text) throw Error('OpenCode 没有返回可显示的正文。');
          return reply.text;
        }
      } catch (e) {
        if (e instanceof Error) throw e;
        if (!String(e).includes('无法连接本机 OpenCode')) throw Error(String(e));
        if (++failures >= 5) throw new Disconnected();
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, failures ? 1500 : 900);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      await new Promise((r) => setTimeout(r, 75));
    }
    if (signal.aborted) throw Error('已停止');
    throw new Disconnected();
  } finally {
    ended = true;
  }
}
export async function prompt(
  c: Conversation,
  p: Provider,
  system: string,
  messages: Message[],
  reply: Message,
  signal: AbortSignal,
  save: () => Promise<void>,
  progress: () => void,
) {
  const first = !c.remote;
  if (first)
    c.remote = await request<string>(`ses_sr${c.id.replaceAll('-', '')}`, {
      type: 'create',
      title: c.title,
      model: model(p),
    });
  const session = c.remote!;
  const latest = messages.at(-1)!;
  const history = first
    ? messages
        .slice(0, -1)
        .map((m) => `${m.role}: ${textOf(m)}`)
        .join('\n')
    : '';
  const text = [
    system,
    history && `<previous_conversation>${history}</previous_conversation>`,
    textOf(latest),
  ]
    .filter(Boolean)
    .join('\n\n');
  const images = (first ? messages : [latest]).flatMap((m) =>
    m.attachments.flatMap((a) => (a.data ? [a.data] : [])),
  );
  const id = `msg_${uid().replaceAll('-', '')}`;
  // trace may contain temporary tool messages or an unproxied input.
  if (!reply.request) {
    const user = c.messages.findLast((m) => m.role === 'user');
    if (user) user.remoteId = id;
  }
  reply.request = id;
  await save();
  if (signal.aborted) throw Error('已停止');
  await submit(session, { type: 'prompt', id, text, images, model: model(p) });
  if (signal.aborted) await interrupt(session);
  return follow(session, id, signal, (text, remoteId) => {
    reply.remoteId = remoteId;
    if (c.mode !== 'agent' || !/^\s*(?:\{|```)/.test(text)) {
      reply.text = text;
      progress();
    }
  });
}
// If the daemon accepted the write but the response was lost, resume by ID.
// Retrying the POST could generate a second billable answer.
async function submit(session: string, action: Action) {
  try {
    await request(session, action);
  } catch (e) {
    if (String(e).includes('无法连接本机 OpenCode')) throw new Disconnected();
    throw e;
  }
}
export async function compactRemote(c: Conversation, signal: AbortSignal, save: () => Promise<void>) {
  c.pendingCompact = `msg_${uid().replaceAll('-', '')}`;
  await save();
  signal.throwIfAborted();
  await submit(c.remote!, { type: 'compact', id: c.pendingCompact });
  if (signal.aborted) await interrupt(c.remote!);
  return follow(c.remote!, c.pendingCompact, signal, () => {}, true);
}
