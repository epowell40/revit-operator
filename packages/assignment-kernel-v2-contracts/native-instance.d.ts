export function nativeInstanceId(env?: Record<string, string | undefined>): string | null;
export function nativeDiscoveryDirectory(env?: Record<string, string | undefined>): string;
export function assertNativeInstanceAuthority(receipt: { url: string; server_epoch: string }, env?: Record<string, string | undefined>): void;
export function readNativeInstanceToken(env?: Record<string, string | undefined>): string;
