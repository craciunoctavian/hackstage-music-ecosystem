export class ConnectError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = "ConnectError"
    this.status = status
  }
}

export async function connectRequest<T>(
  accountId: string, action: string, values: object = {}, signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/connect", {
    method: "POST", cache: "no-store", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...values, accountId, action }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && !signal?.aborted && typeof window !== "undefined") window.dispatchEvent(new Event("hub-session"))
    throw new ConnectError(response.status, typeof data?.error === "string" ? data.error : "Couldn’t load Connect. Try again shortly.")
  }
  return data as T
}
