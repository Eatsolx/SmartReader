import { afterEach, describe, expect, it, vi } from 'vitest';
import { follow, readTurn, prompt } from '../../src/lib/ai/opencode';
import { newConversation, type Message, type Provider } from '../../src/lib/ai/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }));
afterEach(() => {
  invoke.mockReset();
  vi.useRealTimers();
});

const anchor = { id: 'msg_start', type: 'user', text: 'question' };
const reply = { id: 'answer', type: 'assistant', text: 'answer' };
const idle = { id: 'finished', type: 'idle', outcome: 'completed' };

describe('OpenCode session synchronization', () => {
  it('deduplicates page boundaries and ignores an earlier completed request', async () => {
    invoke
      .mockResolvedValueOnce({ messages: [idle, reply], next: 'second' })
      .mockResolvedValueOnce({ messages: [reply, anchor, { ...idle, id: 'older' }] });
    expect(await readTurn('ses_reader', anchor.id)).toEqual([anchor, reply, idle]);
  });

  it('restores by request ID after a lost connection, without replaying the prompt or duplicating text', async () => {
    vi.useFakeTimers();
    const change = vi.fn();
    const frames = [
      { messages: [reply, anchor] },
      null,
      { messages: [reply, anchor] },
      { messages: [idle, reply, anchor] },
    ];
    invoke.mockImplementation(async (_, { id, action }) => {
      expect(id).toBe('ses_reader');
      if (action.type === 'watch') return new Promise(() => {});
      expect(action.type).toBe('messages');
      const frame = frames.shift();
      if (!frame) throw '无法连接本机 OpenCode。';
      return frame;
    });
    const pending = follow('ses_reader', anchor.id, new AbortController().signal, change);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toBe(reply.text);
    expect(change).toHaveBeenCalledExactlyOnceWith(reply.text, reply.id);
  });

  it('does not silently resubmit a checkpoint that predates the POST', async () => {
    vi.useFakeTimers();
    invoke.mockImplementation(async (_, { action }) =>
      action.type === 'watch' ? new Promise(() => {}) : { messages: [idle] },
    );
    const result = expect(
      follow('ses_reader', anchor.id, new AbortController().signal, vi.fn()),
    ).rejects.toThrow('未收到');
    await vi.advanceTimersByTimeAsync(6000);
    await result;
    expect(invoke.mock.calls.every(([, args]) => ['watch', 'messages'].includes(args.action.type))).toBe(
      true,
    );
  });

  it('continues a local transcript once, checkpointing the first question before the server accepts it', async () => {
    const c = newConversation('doc', 'paper.pdf');
    const model: Provider = {
      id: 'oc:p:m',
      openCode: 'p',
      name: 'p',
      baseUrl: 'OpenCode',
      model: 'm',
      auth: '',
      hasKey: false,
      vision: false,
      protocol: 'openai',
      contextChars: 4000,
    };
    const message = (role: Message['role'], text: string): Message => ({
      id: crypto.randomUUID(),
      role,
      text,
      attachments: [],
      created: 1,
    });
    const answer = message('assistant', '');
    c.messages = [
      message('user', 'first question'),
      message('assistant', 'earlier response'),
      message('user', 'next question'),
      answer,
    ];
    const checkpoint = vi.fn(async () => {});
    invoke.mockImplementation(async (_, { action }) => {
      switch (action.type) {
        case 'create':
          return 'ses_reader';
        case 'watch':
          return new Promise(() => {});
        case 'prompt':
          expect(checkpoint).toHaveBeenCalledOnce();
          expect(c.messages[2].remoteId).toBe(action.id);
          expect(answer.request).toBe(action.id);
          expect(action.text).toContain('earlier response');
          return;
        case 'messages':
          return { messages: [idle, reply, { ...anchor, id: answer.request }] };
      }
    });
    await prompt(
      c,
      model,
      'instructions',
      structuredClone(c.messages.slice(0, -1)),
      answer,
      new AbortController().signal,
      checkpoint,
      vi.fn(),
    );
    expect(answer.remoteId).toBe(reply.id);
    expect(c.messages[1].text).toBe('earlier response');
  });
});
