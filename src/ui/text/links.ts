// Addresses, as somebody types them and as they may be opened.
const SAFE = /^(https?|mailto|tel|ftp):/i;

// What somebody types for an address, as one.
export const urlOf = (typed: string): string => {
  const text = typed.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('#') ? text : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text) ? `mailto:${text}` : `https://${text}`;
};

// Nothing else is opened: a file may say anything.
export function openUrl(url: string | undefined): void { if (url && SAFE.test(url)) window.open(url, '_blank', 'noopener,noreferrer'); }
