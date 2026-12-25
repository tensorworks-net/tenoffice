<script lang="ts">
  import { onMount } from 'svelte';
  import Document from '../../components/Document.svelte';

  let asked = $state<URLSearchParams>();
  onMount(() => { asked = new URLSearchParams(location.search); });
</script>

{#if asked}<Document url={asked.get('url') ?? '/book.docx'} index={Number(asked.get('index') ?? 0)} />{/if}
