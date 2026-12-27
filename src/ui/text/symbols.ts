// Signs that are on no key. Those that somebody took last come first.
import { h, onPress } from '../kit/dom.ts';
import type { Kit } from '../kit/flyout.ts';

const GROUPS: readonly (readonly [string, string])[] = [
  ['Signs', '© ® ™ § ¶ † ‡ • … – — ‰ ° ′ ″ № ℃ ℉ ✓ ✗ ★ ☆ ☐ ☑ ♠ ♣ ♥ ♦ ♪ ☎ ✉'], ['Money', '€ £ ¥ ¢ ₹ ₩ ₽ ₺ ₿ ₫ ₪ ₱'], ['Math', '± × ÷ ≈ ≠ ≤ ≥ ∞ √ ∑ ∏ ∫ ∂ ∆ ∇ ∈ ∉ ∩ ∪ ⊂ ⊃ ∀ ∃ ∅ ∠ ⊥ ½ ¼ ¾ ⅓ ⅔ ¹ ² ³'],
  ['Arrows', '← → ↑ ↓ ↔ ↕ ⇐ ⇒ ⇔ ↩ ↪ ➜'], ['Greek', 'α β γ δ ε ζ η θ ι κ λ μ ν ξ ο π ρ σ τ υ φ χ ψ ω Γ Δ Θ Λ Ξ Π Σ Φ Ψ Ω'], ['Letters', 'À Á Â Ã Ä Å Æ Ç È É Ê Ë Ñ Ö Ø Ü ß à á â ã ä å æ ç è é ê ë ñ ö ø ü ÿ Œ œ Š š Ž ž'],
];

export function symbolPanel({ recent }: Kit, pick: (sign: string) => void): Node {
  const tile = (sign: string): HTMLElement => {
    const button = h('button', { class: 'to-tile', type: 'button', style: { 'min-width': '30px', 'min-height': '30px', 'font-size': '16px' } }, sign);
    onPress(button, () => {
      recent.set('symbols', [sign, ...(recent.get('symbols') ?? []).filter((other) => other !== sign)].slice(0, 10));
      pick(sign);
    });
    return button;
  };
  const group = (name: string, signs: readonly string[]): Node[] => [h('div', { class: 'to-heading' }, name), h('div', { class: 'to-gallery', style: { '--columns': '10', gap: '0' } }, ...signs.map(tile))], last = recent.get('symbols') as string[] | undefined;
  return h('div', {}, ...(last ? group('Recent', last) : []), ...GROUPS.flatMap(([name, signs]) => group(name, signs.split(' '))));
}
