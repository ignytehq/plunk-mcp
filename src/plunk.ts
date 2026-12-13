// Hosted API for the active useplunk/plunk codebase. NOT api.useplunk.com —
// that host serves the legacy driaug/plunk API, where every unversioned route
// this server uses (/contacts, /campaigns, /workflows, ...) returns 404.
const DEFAULT_API_URL = "https://next-api.useplunk.com";

export class PlunkClient {
  private apiKey: string;
  private publicKey: string | undefined;
  private baseUrl: string;

  constructor(apiKey: string, baseUrl?: string, publicKey?: string) {
    this.apiKey = apiKey;
    this.publicKey = publicKey;
    this.baseUrl = (baseUrl ?? DEFAULT_API_URL).replace(/\/$/, "");
  }

  private cachedProjectId?: Promise<string | undefined>;

  /**
   * The key's own project id. No endpoint returns it directly, but every
   * record the API hands back carries it, so read it off the first list that
   * has anything in it. Undefined for a project with no records at all.
   */
  projectId(): Promise<string | undefined> {
    this.cachedProjectId ??= (async () => {
      for (const path of ["/domains/project/current", "/contacts?limit=1", "/templates", "/segments", "/campaigns?pageSize=1"]) {
        try {
          const res = (await this.get(path)) as any;
          const rows = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
          const id = rows.find((r: any) => typeof r?.projectId === "string")?.projectId;
          if (id) return id as string;
        } catch {
          // A key without that read permission: try the next list.
        }
      }
      return undefined;
    })().then((id) => {
      if (!id) this.cachedProjectId = undefined; // let a later call find a newly created record
      return id;
    });
    return this.cachedProjectId;
  }

  hasPublicKey(): boolean {
    return Boolean(this.publicKey);
  }

  /**
   * multipart/form-data upload, for the two endpoints that take a file rather
   * than JSON (contact import and image upload). fetch sets the boundary itself
   * when given FormData, so no Content-Type is set here.
   */
  async upload(path: string, field: string, bytes: Uint8Array, filename: string, contentType: string): Promise<unknown> {
    const form = new FormData();
    form.append(field, new Blob([new Uint8Array(bytes)], { type: contentType }), filename);
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" },
      body: form,
    });
    return this.read(res, "POST", path);
  }

  private async read(res: Response, method: string, path: string): Promise<unknown> {
    const text = await res.text();
    let data: unknown = text;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // leave as text
      }
    }
    if (!res.ok) {
      throw new Error(
        `Plunk API ${method} ${path} failed: ${res.status} ${res.statusText} — ${
          typeof data === "string" ? data : JSON.stringify(data)
        }`,
      );
    }
    return data;
  }

  async request(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    opts?: { usePublicKey?: boolean; idempotencyKey?: string },
  ): Promise<unknown> {
    const url = `${this.baseUrl}${path}`;
    const key = opts?.usePublicKey && this.publicKey ? this.publicKey : this.apiKey;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    // Plunk rejects a reused key with 409 rather than replaying the first
    // result, so this makes a retry safe to attempt, not silently idempotent.
    if (opts?.idempotencyKey) {
      headers["Idempotency-Key"] = opts.idempotencyKey;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    return this.read(res, method, path);
  }

  get(path: string) {
    return this.request("GET", path);
  }
  post(path: string, body?: unknown, opts?: { idempotencyKey?: string }) {
    return this.request("POST", path, body ?? {}, opts);
  }
  publicPost(path: string, body?: unknown, opts?: { idempotencyKey?: string }) {
    return this.request("POST", path, body ?? {}, { ...opts, usePublicKey: true });
  }
  put(path: string, body?: unknown) {
    return this.request("PUT", path, body ?? {});
  }
  patch(path: string, body?: unknown) {
    return this.request("PATCH", path, body ?? {});
  }
  delete(path: string, body?: unknown) {
    return this.request("DELETE", path, body);
  }
}
