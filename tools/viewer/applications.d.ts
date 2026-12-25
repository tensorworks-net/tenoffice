// The module that server.ts makes up.
declare module 'tenoffice:applications' {
  export const readers: Readonly<Record<string, { readonly app: string; readonly read: () => Promise<Record<string, unknown>> }>>; // by extension
  export const layouts: Readonly<Record<string, () => Promise<Record<string, unknown>>>>;
}
