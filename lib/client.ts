export async function api<T = any>(path: string, method = "GET", data?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: data ? { "Content-Type": "application/json" } : undefined, body: data ? JSON.stringify(data) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message ?? "Something went wrong. Try again.");
  return json;
}
