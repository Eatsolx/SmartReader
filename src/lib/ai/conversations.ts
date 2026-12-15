import { newConversation, uid, tools as toolNames } from './types';
import type { Attachment, Conversation, Message, ToolRun } from './types';

/** Drafts are recoverable, but do not become sessions until a question is sent. */
export const hasConversation = (c: Conversation): boolean => c.messages.some((m) => m.role === 'user');
export const hasDraft = (c: Conversation): boolean =>
  Boolean(c.draft.trim() || c.draftAttachments.length || c.preparing || c.queued?.length);
export const isBlankConversation = (c: Conversation): boolean =>
  !c.messages.length && !c.summary && !hasDraft(c);

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('会话文件中有无效记录。');
  return value as Record<string, unknown>;
};
function text(value: unknown, max: number, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || value.length > max) throw Error('会话文字或名称超出限制。');
  return value;
}
function attachment(input: unknown): Attachment {
  const a = record(input),
    type = a.type;
  if (type !== 'text' && type !== 'image') throw Error('不支持的附件类型。');
  const out: Attachment = { id: uid(), name: text(a.name, 512), type };
  if (type === 'image') {
    out.data = text(a.data, 14_000_000);
    if (!/^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=\r\n]+$/i.test(out.data))
      throw Error('只允许内嵌图片，不允许远程图片或可执行附件。');
  } else out.text = text(a.text, 1_000_000, '');
  if (a.page !== undefined) {
    if (!Number.isInteger(a.page) || Number(a.page) < 1 || Number(a.page) > 1_000_000)
      throw Error('无效的引用页码。');
    out.page = Number(a.page);
  }
  if (a.documentId !== undefined) out.documentId = text(a.documentId, 512);
  if (a.anchor !== undefined) {
    const { from, to, version, rotation, area } = record(a.anchor);
    if (
      typeof from === 'number' &&
      typeof to === 'number' &&
      Number.isSafeInteger(from) &&
      Number.isSafeInteger(to) &&
      from >= 0 &&
      to >= from
    ) {
      out.anchor = { from, to, version: text(version, 128, '') };
    } else if (
      typeof rotation === 'number' &&
      [0, 90, 180, 270].includes(rotation) &&
      Array.isArray(area) &&
      area.length === 4 &&
      area.every((n) => typeof n === 'number' && n >= 0 && n <= 1)
    ) {
      out.anchor = { area, rotation };
    }
  }
  return out;
}
function attachments(value: unknown): Attachment[] {
  if (!Array.isArray(value) || value.length > 8) throw Error('每条消息最多 8 个附件。');
  return value.map(attachment);
}
function tools(value: unknown): ToolRun[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 6) throw Error('工具记录超出限制。');
  return value.map((input) => {
    const t = record(input);
    if (!toolNames.some((name) => name === t.tool)) throw Error('不支持的工具记录。');
    return {
      id: uid(),
      tool: t.tool as ToolRun['tool'],
      input: text(t.input, 80000),
      result: text(t.result, 20000),
      status: t.status === 'done' ? 'done' : 'error',
    };
  });
}
function message(input: unknown): Message {
  const m = record(input);
  if (m.role !== 'user' && m.role !== 'assistant') throw Error('无效的消息角色。');
  if (
    m.status !== undefined &&
    (typeof m.status !== 'string' || !['streaming', 'stopped', 'error', 'done'].includes(m.status))
  )
    throw Error('无效的生成状态。');
  const created =
    typeof m.created === 'number' && Number.isFinite(new Date(m.created).getTime()) ? m.created : Date.now();
  return {
    id: uid(),
    role: m.role,
    text: text(m.text, 1_000_000),
    attachments: attachments(m.attachments),
    created,
    status: m.status === 'streaming' ? 'stopped' : (m.status as Message['status']),
    error: m.error === undefined ? undefined : text(m.error, 16000),
    superseded: m.superseded === true,
    tools: tools(m.tools),
    model: typeof m.model === 'string' ? m.model.slice(0, 512) : undefined,
    mode: m.mode === 'agent' || m.mode === 'chat' ? m.mode : undefined,
    proposal: m.proposal === undefined ? undefined : text(m.proposal, 12000),
  };
}
export function importConversations(source: string): Conversation[] {
  if (source.length > 32 * 1024 * 1024) throw Error('会话导入文件不能超过 32 MiB。');
  const parsed: unknown = JSON.parse(source),
    root = record(parsed);
  if (root.format !== undefined && root.format !== 'smartreader-conversations')
    throw Error('不是 SmartReader 会话文件。');
  const values =
    root.format === 'smartreader-conversations'
      ? root.version === 1
        ? root.conversations
        : (() => {
            throw Error('不支持的会话文件版本。');
          })()
      : [root]; // Also accepts this application's original single-conversation exports.
  if (!Array.isArray(values) || !values.length || values.length > 100)
    throw Error('一次可导入 1–100 段会话。');
  const imported = values.map((input) => {
    const c = record(input);
    if (!Array.isArray(c.messages) || c.messages.length > 10000) throw Error('会话消息超出限制。');
    const out = newConversation(text(c.documentId, 512, ''), text(c.documentName, 2048, ''), '');
    out.title = text(c.title, 2048);
    out.messages = c.messages.map(message);
    out.summary = text(c.summary, 1_000_000, '');
    const through = c.compactedThrough ?? 0;
    if (
      !Number.isInteger(through) ||
      Number(through) < 0 ||
      Number(through) > out.messages.length ||
      (Number(through) > 0 && !out.summary)
    )
      throw Error('无效的 compact 历史位置。');
    out.compactedThrough = Number(through);
    out.draft = text(c.draft, 1_000_000, '');
    out.draftAttachments = c.draftAttachments === undefined ? [] : attachments(c.draftAttachments);
    if (c.queued !== undefined && !Array.isArray(c.queued)) throw Error('会话队列格式无效。');
    const pending = [...(c.preparing ? [c.preparing] : []), ...(c.queued ?? [])];
    if (pending.length) {
      out.queued = pending.map(message);
      if (out.queued.some((m) => m.role !== 'user')) throw Error('队列中只允许未发送的问题。');
    }
    if (c.context === false) out.context = false;
    out.pinned = c.pinned === true;
    out.archived = c.archived === true;
    out.mode = c.mode === 'agent' ? 'agent' : 'chat';
    // Never import a provider, key, endpoint, tool capability or another record's ID.
    return out;
  });
  // Resolve links only within this backup, never against a live conversation.
  const ids = new Map(values.map((v, i) => [v.id, imported[i]]));
  for (const [i, raw] of values.entries()) {
    const c = imported[i];
    const parent = typeof raw.parentId === 'string' && ids.get(raw.parentId);
    if (!parent || parent === c || parent.documentId !== c.documentId) continue;
    c.parentId = parent.id;
    const count = raw.inheritedCount;
    if (Number.isInteger(count) && count >= 0 && count <= Math.min(parent.messages.length, c.messages.length))
      c.inheritedCount = count;
  }
  return imported;
}
export function conversationPackage(conversations: Conversation[]): string {
  const localOnly = new Set(['remote', 'remoteId', 'request', 'pendingCompact', 'providerId', 'documentKey']);
  return JSON.stringify(
    { format: 'smartreader-conversations', version: 1, conversations },
    (key, value) => (localOnly.has(key) ? undefined : value),
    2,
  );
}
export function forkConversation(source: Conversation, through: number, number = 1): Conversation {
  if (!Number.isInteger(through) || through < -1 || through >= source.messages.length)
    throw Error('无效的分支位置。');
  const out = newConversation(source.documentId, source.documentName, source.providerId);
  out.documentKey = source.documentKey;
  out.title =
    through < 0
      ? `分支 ${number}`
      : `分支 ${number} · ${source.title.replace(/^分支 \d+ · /, '')}`.slice(0, 80);
  out.parentId = source.id;
  out.inheritedCount = through + 1;
  out.mode = source.mode;
  out.context = source.context;
  out.messages = (JSON.parse(JSON.stringify(source.messages.slice(0, through + 1))) as Message[]).map(
    ({ remoteId, request, ...m }) => ({ ...m, id: uid(), tools: m.tools?.map((t) => ({ ...t, id: uid() })) }),
  );
  // A later retry only superseded this answer in the source conversation.
  const last = out.messages.at(-1);
  if (last?.superseded) delete last.superseded;
  // A summary can contain facts from after the branch point. Use originals instead.
  return out;
}

/** Walk in display order. Orphans and malformed backup cycles remain navigable. */
export function branchFamily(items: Conversation[], current: Conversation) {
  const byId = new Map(items.map((c) => [c.id, c]));
  const seen = new Set<string>();
  let root = current;
  while (root.parentId && !seen.has(root.id)) {
    seen.add(root.id);
    const parent = byId.get(root.parentId);
    if (!parent) break;
    root = parent;
  }
  seen.clear();
  const children = new Map<string, Conversation[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    const group = children.get(item.parentId) ?? [];
    group.push(item);
    children.set(item.parentId, group);
  }
  const result: { session: Conversation; depth: number }[] = [];
  const stack = [{ session: root, depth: 0 }];
  while (stack.length) {
    const row = stack.pop()!;
    if (seen.has(row.session.id)) continue;
    seen.add(row.session.id);
    result.push(row);
    for (const child of children.get(row.session.id) ?? [])
      stack.push({ session: child, depth: row.depth + 1 });
  }
  return result;
}
export function matchesConversation(c: Conversation, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  const matches = (s: string) => s.toLocaleLowerCase().includes(q);
  const included = (a: Attachment) => matches(a.name) || (!!a.text && matches(a.text));
  return (
    !q ||
    [c.title, c.documentName, c.summary, c.draft].some(matches) ||
    c.draftAttachments.some(included) ||
    [...c.messages, ...(c.queued ?? [])].some((m) => matches(m.text) || m.attachments.some(included))
  );
}
export function conversationMarkdown(c: Conversation): string {
  return (
    `# ${c.title}\n\n文档：${c.documentName || '无'}\n\n${c.summary ? `## 历史摘要\n\n${c.summary}\n\n` : ''}` +
    c.messages
      .map(
        (m) =>
          `## ${m.role === 'user' ? '你' : 'AI'}${m.superseded ? '（已重新生成）' : ''}\n\n${m.text}\n\n${m.attachments.map((a) => `> 附件：${a.name}${a.page ? ` · p.${a.page}` : ''}\n\n${a.text ?? (a.type === 'image' ? '（图片保存在 JSON 导出中）' : '')}`).join('\n\n')}${m.tools?.map((t) => `\n\n### 工具：${t.tool}\n\n${t.input}\n\n${t.result}`).join('') ?? ''}`,
      )
      .join('\n\n---\n\n')
  );
}
