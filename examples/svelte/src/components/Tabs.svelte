<script lang="ts">
  // The sheets of a workbook or the slides of a presentation, to choose one.
  interface Props { names: readonly string[]; index: number; choose: (index: number) => void }
  const { names, index, choose }: Props = $props();
</script>

<nav>
  {#each names as name, i}<button aria-current={i === index} onclick={() => { choose(i); }}>{name}</button>{/each}
</nav>

<style>
  nav { display: flex; overflow-x: auto; border-top: 1px solid #ccc; background: white; }
  button { flex: none; padding: 8px 14px; border: 0; background: none; font: inherit; }
  [aria-current=true] { box-shadow: inset 0 2px black; }
</style>
