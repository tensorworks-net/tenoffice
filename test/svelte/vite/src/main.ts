import { mount } from 'svelte';
import Document from './components/Document.svelte';

const asked = new URLSearchParams(location.search);
mount(Document, { target: document.querySelector('#app')!, props: { url: asked.get('url') ?? '/book.docx', index: Number(asked.get('index') ?? 0) } });
