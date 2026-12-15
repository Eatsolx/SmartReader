<script lang="ts">
  import { MarkdownStream } from '../lib/markdown/render';
  import MarkdownActions from './MarkdownActions.svelte';
  import 'katex/dist/katex.min.css';
  import '../markdown.css';
  let { text, onpage }: { text: string; onpage: (page: number, name?: string) => void } = $props();
  const stream = new MarkdownStream();
  const blocks = $derived(stream.render(text));
</script>

<MarkdownActions {onpage}>
  <div class="safe-markdown">
    {#each blocks as html}<div>{@html html}</div>{/each}
  </div>
</MarkdownActions>
