<script lang="ts">
  // The page around a document: opens any file, takes back what was done, saves in any format, and has a second window with the same
  // document. It is for trying the library, and for whoever wants to see how little it takes.
  import { onMount } from 'svelte';
  import type { SavedAs } from '@tensorworks-net/tenoffice';
  import type { Opened } from './open.ts';
  import { fileIn, share } from './together.ts';

  let opened = $state.raw<Opened>(), formats = $state.raw<readonly SavedAs[]>([]), chosen = $state(0);
  let says = $state('Open a document, a workbook or a presentation, or drop one here.'), can = $state.raw({ undo: false, redo: false });
  let height = $state<number>(), chooser: HTMLInputElement, room = '', leave = (): void => {};

  const failed = (error: unknown): void => { says = error instanceof Error ? error.message : String(error); };

  async function open(name: string, file: Promise<ArrayBuffer>, inRoom = `${Math.random()}`): Promise<void> {
    says = `Opening ${name}…`;
    try {
      const [office, buffer] = await Promise.all([import('./open.ts'), file]), data = new Uint8Array(buffer);
      const next = await office.open(name, data, () => prompt(`The password of ${name}`)), { editor } = next;
      leave();
      const ends = [share(inRoom, { name, data }, editor), editor.on(() => { can = { undo: editor.canUndo, redo: editor.canRedo }; })];
      leave = () => { for (const end of ends) end(); };
      [opened, room, says, can] = [next, inRoom, '', { undo: false, redo: false }];
      formats = await office.formats(next);
      chosen = Math.max(0, formats.findIndex(({ extensions }) => extensions.some((extension) => name.toLowerCase().endsWith(`.${extension}`))));
    } catch (error) { failed(error); }
  }
  const openFile = (file: File | undefined): void => { if (file) void open(file.name, file.arrayBuffer()); };

  async function save(): Promise<void> {
    const format = formats[chosen]!, name = `${opened!.name.replace(/\.\w+$/, '')}.${format.extensions[0]}`, lost = new Set<string>();
    says = `Saving ${name}…`;
    try {
      const { save } = await import('./open.ts'), url = URL.createObjectURL(await save(opened!, format, { onWarning: ({ message }) => { lost.add(message); } }));
      Object.assign(document.createElement('a'), { href: url, download: name }).click();
      setTimeout(() => { URL.revokeObjectURL(url); }, 60_000);
      says = [...lost].join('. ');
    } catch (error) { failed(error); }
  }

  onMount(() => {
    const asked = new URLSearchParams(location.search), url = asked.get('url'), shared = asked.get('with');
    if (url) void open(url.split('/').at(-1)!, fetch(url).then((answer) => answer.arrayBuffer()));
    openFile(chooser.files?.[0]);          // a page that comes from a server can be used before all of this is there
    if (shared) void fileIn(shared).then(({ name, data }) => open(name, Promise.resolve(data.buffer), shared));
    // The keyboard on a screen covers a part of the page, which is therefore only as high as what is seen of it.
    const view = visualViewport!, resize = (): void => { height = view.height; }, ending = new AbortController();
    view.addEventListener('resize', resize, { signal: ending.signal });
    resize();
    return () => { ending.abort(); leave(); };
  });
</script>

<svelte:head><title>{opened?.name ?? 'tenoffice'}</title></svelte:head>
<svelte:window ondragover={(event) => { event.preventDefault(); }} ondrop={(event) => { event.preventDefault(); openFile(event.dataTransfer?.files[0]); }} />

<div class="office" style:height={height ? `${height}px` : '100dvh'}>
  <header>
    <input type="file" aria-label="Open" bind:this={chooser} onchange={({ currentTarget }) => { openFile(currentTarget.files?.[0]); }}>
    {#if opened}
      <!-- What is selected stays so, and the keyboard on a screen stays up. -->
      <span role="presentation" onmousedown={(event) => { event.preventDefault(); }}>
        <button disabled={!can.undo} onclick={() => { opened!.editor.undo(); }}>Undo</button>
        <button disabled={!can.redo} onclick={() => { opened!.editor.redo(); }}>Redo</button>
      </span>
      <span>
        <select aria-label="Format" bind:value={chosen}>{#each formats as { id }, i}<option value={i}>{id}</option>{/each}</select>
        <button disabled={!formats.length} onclick={save}>Save</button>
      </span>
      <button onclick={() => { window.open(`?with=${room}`); }}>Second window</button>
    {/if}
    <output>{says}</output>
  </header>
  <main>{#key opened}{#if opened}<opened.View {...opened.props} />{/if}{/key}</main>
</div>

<style>
  .office { display: flex; flex-direction: column; font: 14px system-ui, sans-serif; }
  header { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 8px 16px; border-bottom: 1px solid #ccc; }
  header > * { max-width: 100%; }
  main { flex: 1; min-height: 0; }
  main > :global(*) { height: 100%; }
</style>
