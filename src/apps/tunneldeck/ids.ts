function randomUuid(): string {
  const cryptoApi =
    typeof globalThis.crypto === "undefined" ? null : globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
}

/** 生成稳定、可读的本地 id；WebView2 支持 randomUUID，浏览器预览时降级。 */
export function newId(prefix: string): string {
  return `${prefix}_${randomUuid()}`;
}

/** Cloudflare 隧道 UUID（无前缀），new/编辑时写入本地元数据。 */
export function newUuid(): string {
  return randomUuid();
}
