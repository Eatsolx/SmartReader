import type { Provider, Protocol } from './types';
export type Preset = {
  name: string;
  baseUrl: string;
  protocol: Protocol;
  model: string;
  vision: boolean;
  auth?: string;
};
// Independently maintained API roots. CC Switch inspired the preset/custom architecture.
export const presets: Preset[] = [
  {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'responses',
    model: 'gpt-4.1',
    vision: true,
  },
  {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic',
    model: 'claude-sonnet-4-5',
    vision: true,
  },
  {
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    protocol: 'gemini',
    model: 'gemini-2.5-flash',
    vision: true,
  },
  {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai',
    model: 'deepseek-chat',
    vision: false,
  },
  {
    name: 'Kimi 国内',
    baseUrl: 'https://api.moonshot.cn/v1',
    protocol: 'openai',
    model: 'kimi-k2.6',
    vision: false,
  },
  {
    name: 'Kimi 国际',
    baseUrl: 'https://api.moonshot.ai/v1',
    protocol: 'openai',
    model: 'kimi-k2.6',
    vision: false,
  },
  {
    name: '通义千问 国内',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    model: 'qwen-plus',
    vision: false,
  },
  {
    name: '通义千问 国际',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    model: 'qwen-plus',
    vision: false,
  },
  {
    name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    protocol: 'openai',
    model: 'glm-4.5',
    vision: false,
  },
  {
    name: 'MiniMax 国内',
    baseUrl: 'https://api.minimaxi.com/anthropic/v1',
    protocol: 'anthropic',
    model: 'MiniMax-M2',
    vision: false,
  },
  {
    name: 'MiniMax 国际',
    baseUrl: 'https://api.minimax.io/anthropic/v1',
    protocol: 'anthropic',
    model: 'MiniMax-M2',
    vision: false,
  },
  {
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    protocol: 'openai',
    model: 'deepseek-ai/DeepSeek-V3.2',
    vision: false,
  },
  {
    name: 'SiliconFlow 国际',
    baseUrl: 'https://api.siliconflow.com/v1',
    protocol: 'openai',
    model: 'deepseek-ai/DeepSeek-V3.2',
    vision: false,
  },
  {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai',
    model: 'openai/gpt-4.1',
    vision: true,
  },
  {
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai',
    model: 'llama-3.3-70b-versatile',
    vision: false,
  },
  {
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    protocol: 'openai',
    model: '',
    vision: false,
  },
  {
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    protocol: 'openai',
    model: '',
    vision: false,
  },
  { name: 'xAI', baseUrl: 'https://api.x.ai/v1', protocol: 'openai', model: 'grok-4', vision: true },
  {
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    protocol: 'openai',
    model: 'mistral-large-latest',
    vision: false,
  },
  {
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    protocol: 'openai',
    model: '',
    vision: false,
  },
  {
    name: '火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    protocol: 'openai',
    model: '',
    vision: true,
  },
  {
    name: '腾讯混元',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    protocol: 'openai',
    model: 'hunyuan-turbos-latest',
    vision: false,
  },
  {
    name: '百度千帆',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    protocol: 'openai',
    model: '',
    vision: false,
  },
  {
    name: 'Azure OpenAI',
    baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1',
    protocol: 'responses',
    model: '',
    vision: true,
    auth: 'api-key',
  },
  {
    name: 'Ollama 本机',
    baseUrl: 'http://127.0.0.1:11434/v1',
    protocol: 'openai',
    model: 'llama3.2',
    vision: false,
  },
  {
    name: 'LM Studio 本机',
    baseUrl: 'http://127.0.0.1:1234/v1',
    protocol: 'openai',
    model: '',
    vision: false,
  },
  { name: '自定义 / NewAPI 网关', baseUrl: '', protocol: 'openai', model: '', vision: false },
];
export function fromPreset(preset: Preset): Provider {
  return {
    ...preset,
    id: crypto.randomUUID(),
    contextChars: 48000,
    hasKey: false,
    auth: preset.auth ?? 'bearer',
  };
}
export function validateProvider(p: Provider): void {
  const url = new URL(p.baseUrl);
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('API 根地址必须使用 HTTPS，本机服务除外；请勿在地址中填密钥或查询参数。');
  if (!p.name.trim()) throw Error('请填写服务名称。');
}
