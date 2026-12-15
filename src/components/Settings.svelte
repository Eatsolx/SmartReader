<script lang="ts">
  import { onMount } from 'svelte';
  import { presets, fromPreset } from '../lib/ai/providers';
  import { saveProvider, models, remove } from '../lib/ai/store';
  import type { Provider, Preferences } from '../lib/ai/types';
  import { native } from '../lib/platform/files';
  import { credentials } from '../lib/platform/desktop';
  import Icon from './Icon.svelte';
  import { networkMetadataEnabled, allowNetworkMetadata } from '../lib/library/metadata';
  import { applyGlass, readGlass, type Glass } from '../lib/state/theme';
  let {
    providers,
    preferences,
    onpreferences,
    onproviders,
    onclose,
    models: catalog,
    offline,
    version,
    reconnect,
  }: {
    providers: Provider[];
    preferences: Preferences;
    onpreferences: (p: Preferences) => Promise<void>;
    onproviders: () => Promise<void>;
    onclose: () => void;
    models: Provider[];
    offline: string;
    version: string;
    reconnect: () => Promise<void>;
  } = $props();
  let query = $state('');
  const matches = $derived(
    catalog.filter((p) => `${p.openCode} ${p.model}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  let dialog: HTMLDialogElement;
  let tab = $state('providers');
  let selected = $state('');
  let editing = $state<Provider | null>(null);
  let key = $state('');
  let keyChanged = $state(false);
  let error = $state('');
  let note = $state('');
  let busy = $state(false);
  let available = $state<string[]>([]);
  let preset = $state('0');
  let original = $state(''),
    discard = $state(false),
    deleting = $state(false),
    metadataAllowed = $state(networkMetadataEnabled());
  let autoExpand = $state(localStorage.getItem('smartreader-next.auto-expand') === 'true');
  const dirty = $derived(Boolean(editing && (keyChanged || JSON.stringify(editing) !== original)));
  function requestClose() {
    if (busy) return;
    if (dirty) {
      discard = true;
      return;
    }
    onclose();
  }
  onMount(() => {
    dialog.showModal();
    return () => dialog.close();
  });
  function edit(p: Provider) {
    editing = { ...p };
    original = providers.some((v) => v.id === p.id) ? JSON.stringify(p) : '';
    selected = p.id;
    key = '';
    keyChanged = false;
    available = [];
    error = '';
    note = '';
    discard = false;
    deleting = false;
  }
  async function save() {
    if (!editing || busy) return;
    busy = true;
    error = '';
    try {
      const saved = await saveProvider(editing, keyChanged ? key : undefined);
      await onproviders();
      edit(saved);
      note = '已保存。';
    } catch (e) {
      error = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }
  async function fetchModels() {
    if (!editing || busy) return;
    error = '';
    busy = true;
    try {
      const saved = await saveProvider(editing, keyChanged ? key : undefined);
      await onproviders();
      edit(saved);
      available = await models(saved);
      note = available.length
        ? `已获取 ${available.length} 个模型；也可手动填写。`
        : '此服务未提供模型列表，请手动填写。';
    } catch (e) {
      error = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }
  async function deleteProvider() {
    if (!editing || busy) return;
    try {
      await remove('providers', editing.id);
      editing = null;
      selected = '';
      deleting = false;
      await onproviders();
    } catch (e) {
      error = String(e);
    }
  }
  async function preference<K extends keyof Preferences>(name: K, value: Preferences[K]) {
    try {
      const next = { ...preferences, [name]: value };
      if (name === 'consent' && !value) delete next.translationProvider;
      await onpreferences(next);
    } catch (e) {
      error = String(e);
    }
  }
</script>

<dialog
  class="settings-dialog"
  bind:this={dialog}
  {onclose}
  oncancel={(e) => {
    e.preventDefault();
    requestClose();
  }}
  onpointerdown={(e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      requestClose();
  }}
  aria-label="设置"
>
  <div class="settings-shell">
    <nav class="settings-nav" aria-label="设置分类">
      <h2>设置</h2>
      <button class:active={tab === 'providers'} onclick={() => (tab = 'providers')}>
        <Icon name="chat" />模型与服务
      </button><button class:active={tab === 'preferences'} onclick={() => (tab = 'preferences')}>
        <Icon name="sliders" />阅读与偏好
      </button><button class:active={tab === 'data'} onclick={() => (tab = 'data')}>
        <Icon name="info" />数据与隐私
      </button><button class="settings-done" onclick={requestClose}>
        完成 <kbd>Esc</kbd>
      </button>
    </nav>
    <section class="settings-content">
      {#if tab === 'providers'}
        <h3>模型与服务</h3>
        {#if native && !editing}
          <section class="opencode-settings">
            <header><strong>OpenCode {version}</strong><button onclick={reconnect}>重新连接</button></header>
            {#if offline}<p class="ai-muted">{offline}</p>
            {:else}
              <input
                type="search"
                placeholder={`搜索 ${catalog.length} 个模型…`}
                aria-label="搜索 OpenCode 模型"
                bind:value={query}
              />
              <div class="models">
                {#each matches as model (model.id)}
                  <button
                    aria-pressed={preferences.selectedProvider === model.id}
                    onclick={() => preference('selectedProvider', model.id)}
                  >
                    <span>{model.model}</span><small>
                      {model.openCode}{model.vision ? ' · 视觉' : ''}
                      {preferences.selectedProvider === model.id ? '✓' : ''}
                    </small>
                  </button>
                {/each}
                {#if !matches.length}<p class="ai-muted">{query ? '没有匹配的模型' : '正在加载…'}</p>{/if}
              </div>
              <p class="ai-muted">所选模型用于新会话。</p>
            {/if}
          </section>
        {/if}
        <h4>直连 API</h4>
        <div class="preset-add">
          <select aria-label="服务商预设" bind:value={preset}>
            {#each presets as p, i}<option value={String(i)}>{p.name}</option>{/each}
          </select><button onclick={() => edit(fromPreset(presets[Number(preset)]))}>添加服务</button>
        </div>
        {#if providers.length}<div class="provider-chips">
            {#each providers as p}<button class:active={selected === p.id} onclick={() => edit(p)}>
                {p.name}
              </button>{/each}
          </div>{/if}
        {#if editing}
          <form
            class="provider-form"
            onsubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label>显示名称<input aria-label="服务名称" bind:value={editing.name} required /></label>
            <div class="settings-two">
              <label>
                API 协议<select aria-label="API 协议" bind:value={editing.protocol}>
                  <option value="openai">OpenAI Chat Completions</option><option value="responses">
                    OpenAI Responses
                  </option><option value="anthropic">Anthropic Messages</option><option value="gemini">
                    Google Gemini
                  </option>
                </select>
              </label><label>
                认证方式<select bind:value={editing.auth}>
                  <option value="bearer">默认 / Bearer</option><option value="api-key">
                    api-key（Azure）
                  </option>
                </select>
              </label>
            </div>
            <label>
              API 根地址<input
                aria-label="API 根地址"
                bind:value={editing.baseUrl}
                type="url"
                placeholder="https://api.example.com/v1"
                required
                spellcheck="false"
              />
            </label>
            <label>
              API 密钥<input
                aria-label="API 密钥"
                type="password"
                autocomplete="new-password"
                value={key}
                oninput={(e) => {
                  key = e.currentTarget.value;
                  keyChanged = true;
                }}
                placeholder={editing.hasKey ? '已保存；留空不更改' : '无需认证时可留空'}
              />
            </label>
            <p class="ai-muted">
              {native ? `密钥保存在${credentials}中。` : '刷新页面后需重新输入密钥。'}
            </p>
            <label>
              模型 ID<input
                aria-label="模型 ID"
                list="provider-models"
                bind:value={editing.model}
                placeholder="填写服务商提供的模型标识"
                spellcheck="false"
              /><datalist id="provider-models">
                {#each available as id}<option value={id}></option>{/each}
              </datalist>
            </label>
            <div class="settings-two">
              <label>
                输入文字预算（字符）<input
                  type="number"
                  min="4000"
                  max="120000"
                  step="1000"
                  bind:value={editing.contextChars}
                />
              </label><label class="checkbox-label">
                <input type="checkbox" bind:checked={editing.vision} />此模型支持图片输入
              </label>
            </div>
            <div class="settings-actions">
              <button type="submit" disabled={busy}>保存服务</button><button
                type="button"
                disabled={busy}
                onclick={fetchModels}
              >
                获取模型列表
              </button><button type="button" class="ai-danger" onclick={() => (deleting = true)}>删除</button>
            </div>
            {#if deleting}<div class="settings-unsaved" role="alert">
                <p>删除此服务配置和{credentials}中的密钥？会话记录会保留。</p>
                <button type="button" onclick={() => (deleting = false)}>取消</button><button
                  type="button"
                  disabled={busy}
                  onclick={deleteProvider}
                >
                  确认删除服务
                </button>
              </div>{/if}
          </form>
        {/if}
      {:else if tab === 'preferences'}
        <h3>阅读与偏好</h3>
        <div class="settings-group">
          <label class="preference-row">
            启动外观<select
              aria-label="启动外观"
              value={preferences.defaultTheme}
              onchange={(e) =>
                preference('defaultTheme', e.currentTarget.value as Preferences['defaultTheme'])}
            >
              <option value="remember">记住上次选择</option><option value="light">始终浅色</option><option
                value="dark"
              >
                始终深色
              </option><option value="system">跟随系统</option>
            </select>
          </label>
          <label class="preference-row">
            液态玻璃<select
              aria-label="液态玻璃"
              value={readGlass()}
              onchange={(e) => applyGlass(e.currentTarget.value as Glass)}
            >
              <option value="regular">标准</option>
              <option value="clear">通透</option>
              <option value="solid">降低透明度</option>
            </select>
          </label>
        </div>
        <div class="settings-group">
          <label class="preference-row">
            <span> 提问时自动附带当前文档 </span><input
              type="checkbox"
              checked={preferences.autoContext}
              onchange={(e) => preference('autoContext', e.currentTarget.checked)}
            />
          </label>
          <label class="preference-row">
            <span>
              自动检索文献资料
              <p class="ai-muted">用标题、DOI 或 arXiv 编号在线补全资料。</p>
            </span><input
              aria-label="自动检索文献资料"
              type="checkbox"
              bind:checked={metadataAllowed}
              onchange={() => allowNetworkMetadata(metadataAllowed)}
            />
          </label>
          <label class="preference-row">
            <span> 打开侧栏时自动扩展窗口 </span><input
              aria-label="自动扩展窗口"
              type="checkbox"
              bind:checked={autoExpand}
              onchange={() => {
                localStorage.setItem('smartreader-next.auto-expand', String(autoExpand));
                window.dispatchEvent(new Event('workspace-preferences'));
              }}
            />
          </label>
        </div>
      {:else}
        <h3>数据与隐私</h3>
        <div class="settings-group privacy">
          <strong>本机存储</strong>
          <p>会话、笔记草稿、附件和摘要保存在{native ? '本机的未加密数据库' : '浏览器'}中。</p>
          {#if native}<p class="ai-muted">
              API 密钥保存在{credentials}中。OpenCode 也会在本机保存会话。
            </p>{/if}
        </div>
        <div class="settings-group privacy">
          <strong>发送给 AI 的内容</strong>
          <p>发送消息时，服务商会收到问题、聊天记录、附件和选中的文档内容。</p>
          <button onclick={() => preference('consent', false)}>下次发送时重新确认</button>
        </div>
      {/if}
      {#if error}<p class="ai-error" role="alert">{error}</p>{/if}{#if note}<p class="ai-muted" role="status">
          {note}
        </p>{/if}
      {#if discard}<div class="settings-unsaved" role="alert">
          <strong>服务配置尚未保存</strong>
          <button onclick={() => (discard = false)}>继续编辑</button><button onclick={onclose}>
            放弃并关闭
          </button>
        </div>{/if}
    </section>
  </div>
</dialog>

<style>
  .opencode-settings {
    background: var(--workspace-bg);
    padding: 14px;
    border-radius: 12px;
  }
  header,
  .models button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  header {
    margin-bottom: 9px;
  }
  header button,
  .models button[aria-pressed='true'] {
    color: var(--mac-accent);
  }
  .models {
    max-height: 165px;
    overflow: auto;
    margin: 6px 0;
  }
  .models button {
    width: 100%;
    text-align: left;
    font-size: 12px;
  }
  .models span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  small {
    flex-shrink: 0;
    color: var(--muted);
  }
  p {
    margin: 7px 0 0;
  }
</style>
