// What signs are called in StarMath.

// Those that stand between two things.
export const OPERATORS: Readonly<Record<string, string>> = {
  '+': '+', '-': '-', '−': '-', '±': '+-', '∓': '-+', '⋅': 'cdot', '·': 'cdot', '×': 'times', '∗': '*', '*': '*', '÷': 'div', '∘': 'circ', '∧': 'and', '∨': 'or', '∪': 'union', '∩': 'intersection',
  '∖': 'setminus', '⊕': 'oplus', '⊖': 'ominus', '⊗': 'otimes', '⊙': 'odot', '⊘': 'odivide', '=': '=', '≠': '<>', '<': '<', '>': '>', '≤': '<=', '≥': '>=', '⩽': 'leslant', '⩾': 'geslant', '≪': '<<', '≫': '>>',
  '≈': 'approx', '∼': 'sim', '≃': 'simeq', '≅': 'cong', '≡': 'equiv', '∝': 'prop', '∥': 'parallel', '⊥': 'ortho', '∣': 'divides', '∤': 'ndivides', '→': 'toward', '⇒': 'drarrow', '⇐': 'dlarrow', '⇔': 'dlrarrow',
  '∈': 'in', '∉': 'notin', '∋': 'owns', '⊂': 'subset', '⊃': 'supset', '⊆': 'subseteq', '⊇': 'supseteq', '⊄': 'nsubset', '⊅': 'nsupset', '⊈': 'nsubseteq', '⊉': 'nsupseteq', '≺': 'prec', '≻': 'succ',
};
// Those of them that may stand before a thing alone.
export const SIGNS: ReadonlySet<string> = new Set('+-−±∓');

// Those that stand for themselves.
export const SYMBOLS: Readonly<Record<string, string>> = {
  '∞': 'infinity', '∂': 'partial', '∇': 'nabla', '∃': 'exists', '∄': 'notexists', '∀': 'forall', '∅': 'emptyset', 'ℵ': 'aleph', 'ℏ': 'hbar', 'ℜ': 'Re', 'ℑ': 'Im', '℘': 'wp',
  '…': 'dotslow', '⋯': 'dotsaxis', '⋮': 'dotsvert', '⋱': 'dotsdown', '⋰': 'dotsup', '←': 'leftarrow', '↑': 'uparrow', '↓': 'downarrow', ',': ',', ';': ';', '\v': 'newline', '\u2003': '~', '\u00a0': '~',
  '\u200b': '{}', '\u2061': '{}', '\u2062': '{}', '\u2063': '{}', '\u2064': '{}',
};

export const BRACKET_NAMES: Readonly<Record<string, string>> = {
  '(': '(', ')': ')', '[': '[', ']': ']', '{': 'lbrace', '}': 'rbrace', '⟨': 'langle', '⟩': 'rangle', '⌈': 'lceil', '⌉': 'rceil', '⌊': 'lfloor', '⌋': 'rfloor', '⟦': 'ldbracket', '⟧': 'rdbracket',
  '|': 'lline', '‖': 'ldline',
};

// By the name of the accent in LaTeX: over a letter, and over more than one.
export const MARKS: Readonly<Record<string, readonly [narrow: string, wide?: string]>> = {
  hat: ['hat', 'widehat'], tilde: ['tilde', 'widetilde'], vec: ['vec', 'widevec'], bar: ['bar', 'overline'], dot: ['dot'], ddot: ['ddot'], dddot: ['dddot'], acute: ['acute'], grave: ['grave'],
  breve: ['breve'], check: ['check'], mathring: ['circle'], ring: ['circle'], overline: ['bar', 'overline'],
};
