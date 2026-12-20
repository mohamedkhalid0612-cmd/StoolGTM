export const COMPANION_DOWNLOAD = "/downloads/stoolgtm-companion-setup.exe";

export function desktopCompanionLink(action: "pair" | "account", origin: string, options: { code?: string; devices?: string[] }): string {
  const params = new URLSearchParams({ api: origin });
  if (options.code) params.set("code", options.code);
  if (options.devices?.length) params.set("devices", options.devices.join(","));
  return `stoolgtm-companion://${action}?${params}`;
}
