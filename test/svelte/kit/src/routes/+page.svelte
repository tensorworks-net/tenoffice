<script lang="ts">
  // Everything is imported at the top here, so all of it is loaded on the server too. What the server reads is a document as well.
  import { browser } from '$app/environment';
  import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
  import Slide from '../components/Slide.svelte';
  import SheetGrid from '../components/SheetGrid.svelte';
  import WordPages from '../components/WordPages.svelte';

  const { data } = $props();
  const views = [Slide, SheetGrid, WordPages], fonts = browser ? canvasFonts() : undefined;
</script>

<p>{data.title}: {data.words} words. {views.length} views, {fonts ? 'in a browser' : 'on the server'}.</p>
