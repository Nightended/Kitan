import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { renderPage } from "../src/page";

function miniApp(turnstileUnavailable: boolean) {
  const elements = new Map<string, {
    hidden: boolean; disabled: boolean; textContent: string; innerHTML: string; value: string;
    dataset: Record<string, string>; handlers: Record<string, () => void>;
    addEventListener: (name: string, handler: () => void) => void; focus: () => void;
  }>();
  function element(id: string) {
    if (!elements.has(id)) {
      const handlers: Record<string, () => void> = {};
      elements.set(id, {
        hidden: false, disabled: false, textContent: "", innerHTML: "", value: "", dataset: {}, handlers,
        addEventListener: (name, handler) => { handlers[name] = handler; }, focus: () => {},
      });
    }
    return elements.get(id)!;
  }
  const scripts: string[] = [];
  const submissions: Record<string, unknown>[] = [];
  const callbacks: Record<string, (token: string) => void> = {};
  function widget(name: string) {
    return {
      render: (_host: unknown, options: { callback: (token: string) => void }) => {
        callbacks[name] = options.callback;
        return name === "turnstile" ? "widget-id" : 0;
      },
      reset: () => {},
    };
  }
  const window = {
    innerWidth: 390,
    Telegram: { WebApp: {
      initData: "signed", initDataUnsafe: { user: { language_code: "zh" } }, colorScheme: "light",
      ready: () => {}, expand: () => {}, close: () => {},
      MainButton: { onClick: () => {}, hide: () => {}, setParams: () => {} },
    } },
    turnstile: undefined as ReturnType<typeof widget> | undefined,
    grecaptcha: undefined as ReturnType<typeof widget> | undefined,
    kitanRecaptchaLoaded: undefined as (() => void) | undefined,
  };
  const document = {
    documentElement: {}, getElementById: element,
    createElement: () => ({ src: "", remove: () => {}, onload: () => {}, onerror: () => {} }),
    head: { append: (script: { src: string; onload: () => void; onerror: () => void }) => {
      scripts.push(script.src);
      if (script.src.includes("challenges.cloudflare.com")) {
        if (turnstileUnavailable) script.onerror();
        else { window.turnstile = widget("turnstile"); script.onload(); }
      } else {
        window.grecaptcha = widget("recaptcha");
        window.kitanRecaptchaLoaded?.();
      }
    } },
  };
  const script = renderPage("cf-key", "google-key").match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  runInNewContext(script, {
    document, window, navigator: { language: "zh-CN" }, location: { search: "?token=join", reload: () => {} },
    URLSearchParams, setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {},
    fetch: async (path: string, request: { body: string }) => {
      if (path === "/api/open") return { ok: true, status: 200, json: async () => ({ chat_title: "test" }) };
      submissions.push(JSON.parse(request.body));
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  return { element, scripts, submissions, callbacks };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("the Mini App can switch to Google when the Turnstile script fails", async () => {
  const page = miniApp(true);
  await settle();
  const button = page.element("provider-switch");
  expect(button.hidden).toBe(false);
  expect(button.textContent).toContain("Google reCAPTCHA");
  expect(page.scripts.every((src) => !src.includes("recaptcha.net"))).toBe(true);
  button.handlers.click();
  await settle();
  expect(page.scripts.some((src) => src.includes("recaptcha.net"))).toBe(true);
  expect(page.element("recaptcha-widget").hidden).toBe(false);
  expect(page.element("turnstile-widget").hidden).toBe(true);
  page.callbacks.recaptcha("google-token");
  await settle();
  expect(page.submissions).toHaveLength(1);
  expect(page.submissions[0]).toMatchObject({ recaptchaToken: "google-token", token: "join" });
  expect(page.submissions[0]).not.toHaveProperty("turnstileToken");
  expect(page.element("app").dataset.state).toBe("success");
  expect(button.hidden).toBe(true);
});

test("switching providers hides the old widget and ignores its callback", async () => {
  const page = miniApp(false);
  await settle();
  const button = page.element("provider-switch");
  expect(page.element("turnstile-widget").hidden).toBe(false);
  button.handlers.click();
  await settle();
  page.callbacks.turnstile("hidden-cf-token");
  expect(page.submissions).toHaveLength(0);
  button.handlers.click();
  await settle();
  expect(page.element("turnstile-widget").hidden).toBe(false);
  page.callbacks.recaptcha("hidden-google-token");
  expect(page.submissions).toHaveLength(0);
  page.callbacks.turnstile("cf-token");
  await settle();
  expect(page.submissions).toHaveLength(1);
  expect(page.submissions[0]).toMatchObject({ turnstileToken: "cf-token" });
});
