<script lang="ts">
  import type { PDFDocumentProxy } from 'pdfjs-dist';
  let {
    pdf,
    name,
    size,
    libraryId,
    onlibrary,
  }: { pdf: PDFDocumentProxy | null; name: string; size: number; libraryId?: string; onlibrary: () => void } =
    $props();
  let fields = $state<{ title: string; author: string; subject: string }>({
    title: '',
    author: '',
    subject: '',
  });
  $effect(() => {
    const document = pdf;
    fields = { title: '', author: '', subject: '' };
    if (document)
      void document
        .getMetadata()
        .then(({ info }) => {
          if (document !== pdf) return;
          const value = info as Record<string, unknown>;
          fields = {
            title: typeof value.Title === 'string' ? value.Title : '',
            author: typeof value.Author === 'string' ? value.Author : '',
            subject: typeof value.Subject === 'string' ? value.Subject : '',
          };
        })
        .catch(() => {});
  });
</script>

<aside class="document-inspector" aria-label="当前文档资料">
  <h2>{fields.title || name}</h2>
  <dl>
    {#if fields.title && fields.title !== name}<dt>文件</dt>
      <dd>{name}</dd>{/if}
    <dt>页数</dt>
    <dd>{pdf?.numPages ?? '—'}</dd>
    <dt>大小</dt>
    <dd>{(size / 1048576).toFixed(2)} MB</dd>
    {#if fields.author}<dt>作者</dt>
      <dd>{fields.author}</dd>{/if}
    {#if fields.subject}<dt>主题</dt>
      <dd>{fields.subject}</dd>{/if}
  </dl>
  <button onclick={onlibrary}>{libraryId ? '编辑文献资料' : '在文档库中整理…'}</button>
</aside>
