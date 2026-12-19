interface SiteverifyResponse {
  success?: boolean;
  hostname?: string;
  "error-codes"?: string[];
}

// Google may return success alongside an error when the free quota is exhausted.
// Treat every error, hostname mismatch, and unavailable service as a failed check.
export async function verifyRecaptcha(
  secret: string,
  token: string,
  remoteIp: string | null,
  expectedHostname: string,
): Promise<string | null> {
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const response = await fetch("https://www.recaptcha.net/recaptcha/api/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(8_000),
    });
    const result = (await response.json().catch(() => ({}))) as SiteverifyResponse;
    const errors = result["error-codes"];
    if (errors !== undefined && (!Array.isArray(errors) || errors.length > 0)) return "provider-error";
    if (!response.ok || result.success !== true) return `rejected-${response.status}`;
    if (result.hostname !== expectedHostname) return `hostname-mismatch:${result.hostname}`;
    return null;
  } catch {
    return "unavailable";
  }
}
