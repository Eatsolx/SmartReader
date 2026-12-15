export type Protocol = 'openai' | 'responses' | 'anthropic' | 'gemini';
export type Provider = {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  model: string;
  vision: boolean;
  contextChars: number;
  auth: string;
  hasKey: boolean;
  openCode?: string;
};
export type Anchor = { from?: number; to?: number; version?: string; area?: number[]; rotation?: number };
export type Attachment = {
  id: string;
  name: string;
  type: 'text' | 'image';
  text?: string;
  data?: string;
  page?: number;
  documentId?: string;
  documentKey?: string;
  anchor?: Anchor;
};
export const tools = [
  'document_info',
  'search_document',
  'read_pages',
  'get_outline',
  'get_selection',
  'get_page_image',
  'read_markdown',
  'search_library',
  'propose_edit',
] as const;
export type ToolName = (typeof tools)[number];
export type ToolRun = {
  id: string;
  tool: ToolName;
  input: string;
  result: string;
  status: 'running' | 'done' | 'error';
};
export type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments: Attachment[];
  created: number;
  status?: 'streaming' | 'stopped' | 'error' | 'done';
  error?: string;
  superseded?: boolean;
  tools?: ToolRun[];
  model?: string;
  mode?: 'chat' | 'agent';
  remoteId?: string;
  request?: string;
  proposal?: string;
};
export type Conversation = {
  id: string;
  title: string;
  documentId: string;
  documentKey?: string;
  documentName: string;
  providerId: string;
  messages: Message[];
  summary: string;
  compactedThrough: number;
  updated: number;
  draft: string;
  draftAttachments: Attachment[];
  pinned?: boolean;
  archived?: boolean;
  mode?: 'chat' | 'agent';
  parentId?: string;
  inheritedCount?: number;
  remote?: string;
  scroll?: number;
  unread?: boolean;
  coverage?: string;
  queued?: Message[];
  preparing?: Message;
  pendingCompact?: string;
  context?: boolean;
};
export type Preferences = {
  id: 'general';
  defaultTheme: 'remember' | 'light' | 'dark' | 'system';
  autoContext: boolean;
  consent: boolean;
  consentProvider?: string;
  translationProvider?: string;
  selectedProvider: string;
};
export const defaultPreferences: Preferences = {
  id: 'general',
  defaultTheme: 'remember',
  autoContext: true,
  consent: false,
  selectedProvider: '',
};
export const uid = () => crypto.randomUUID();
export function newConversation(documentId = '', documentName = '', providerId = ''): Conversation {
  return {
    id: uid(),
    title: '新对话',
    documentId,
    documentName,
    providerId,
    messages: [],
    summary: '',
    compactedThrough: 0,
    updated: Date.now(),
    draft: '',
    draftAttachments: [],
  };
}
