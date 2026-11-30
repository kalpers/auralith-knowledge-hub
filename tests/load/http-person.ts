import { StepError } from "./stats";

/**
 * One person over HTTP, as a browser without scripts would be: their own cookies, and their own
 * network address as the Phase 19 proxy would forward it (Phase 18 D4).
 */
export class HttpPerson {
  private readonly cookies = new Map<string, string>();

  constructor(
    readonly baseUrl: string,
    readonly address: string,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      "X-Forwarded-For": this.address,
      Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      ...extra,
    };
  }

  private keep(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  }

  /** Signs in through Auth.js, as the sign-in form does. Refused or limited sign-ins throw. */
  async signIn(email: string, password: string): Promise<void> {
    const csrf = await fetch(`${this.baseUrl}/api/auth/csrf`, { headers: this.headers() });
    this.keep(csrf);
    if (!csrf.ok) throw new StepError(String(csrf.status));
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const response = await fetch(`${this.baseUrl}/api/auth/callback/credentials`, {
      method: "POST",
      redirect: "manual",
      headers: this.headers({ "Content-Type": "application/x-www-form-urlencoded", Origin: this.baseUrl }),
      body: new URLSearchParams({ email, password, csrfToken, callbackUrl: `${this.baseUrl}/`, json: "true" }),
    });
    this.keep(response);
    await response.arrayBuffer();
    if (![...this.cookies.keys()].some((name) => name.endsWith("scribehall.session"))) {
      throw new StepError(response.status === 429 ? "429" : "sign-in-refused");
    }
  }

  /** Reads the whole answer. Anything but `expect` throws with the status as its code. */
  async get(path: string, expect = 200): Promise<string> {
    const response = await fetch(`${this.baseUrl}${path}`, { headers: this.headers(), redirect: "manual" });
    this.keep(response);
    const body = await response.text();
    if (response.status !== expect) throw new StepError(String(response.status));
    return body;
  }

  /** Reads an answer's bytes without keeping them, for downloads. */
  async download(path: string): Promise<number> {
    const response = await fetch(`${this.baseUrl}${path}`, { headers: this.headers(), redirect: "manual" });
    const size = (await response.arrayBuffer()).byteLength;
    if (response.status !== 200) throw new StepError(String(response.status));
    return size;
  }

  async postJson<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/json", Origin: this.baseUrl }),
      body: JSON.stringify(body),
    });
    this.keep(response);
    const text = await response.text();
    if (!response.ok) throw new StepError(String(response.status));
    return JSON.parse(text) as T;
  }

  /** Calls a server action as React does, by its ID from the build (quick find). */
  async action(path: string, actionId: string, args: unknown[]): Promise<string> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers({
        "Next-Action": actionId,
        "Content-Type": "text/plain;charset=UTF-8",
        Accept: "text/x-component",
        Origin: this.baseUrl,
      }),
      body: JSON.stringify(args),
    });
    this.keep(response);
    const text = await response.text();
    if (!response.ok) throw new StepError(String(response.status));
    return text;
  }

  /** The cookies, for a browser context or a WebSocket. */
  cookieList(): { name: string; value: string }[] {
    return [...this.cookies].map(([name, value]) => ({ name, value }));
  }
}
