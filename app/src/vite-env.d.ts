/// <reference types="vite/client" />

declare const __PFWA_PROGRAM_ID__: string;
declare const __PFWA_DEPLOY__: Record<string, unknown>;
declare const __PFWA_RPC_PROXY__: boolean;

interface ImportMetaEnv {
  readonly VITE_SOLANA_CLUSTER?: string;
  readonly VITE_SOLANA_RPC_URL?: string;
  readonly VITE_PFWA_PROGRAM_ID?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
