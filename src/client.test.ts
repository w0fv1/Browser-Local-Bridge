import { afterEach, describe, expect, it, vi } from "vitest"
import { BrowserLocalBridgeClient } from "./client"
import { BitBrowserAdapter } from "./adapter"

class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static readonly instances: FakeWebSocket[] = []

  readonly url: string
  readyState = FakeWebSocket.OPEN
  binaryType = "blob"

  constructor(url: string | URL) {
    super()
    this.url = String(url)
    FakeWebSocket.instances.push(this)
  }

  send(): void {
  }

  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) {
      return
    }
    this.readyState = FakeWebSocket.CLOSED
    this.dispatchEvent(new Event("close"))
  }
}

describe("BrowserLocalBridgeClient", () => {
  afterEach(() => {
    FakeWebSocket.instances.length = 0
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("closes active tunnel sockets when disconnected", () => {
    vi.stubGlobal("WebSocket", FakeWebSocket)
    const client = new BrowserLocalBridgeClient({
      bridgeId: "bridge-id",
      bridgeToken: "bridge-token",
      controlUrl: "/control",
      localBaseUrl: "http://127.0.0.1:54345",
    })
    const state = client as unknown as {
      localTunnelUrls: Map<string, string>
      openTunnel(message: { type: "tunnel.open"; tunnelId: string; providerUrl: string }): void
    }
    state.localTunnelUrls.set("tunnel-id", "ws://127.0.0.1:9222/devtools/browser/id")
    state.openTunnel({
      type: "tunnel.open",
      tunnelId: "tunnel-id",
      providerUrl: "ws://server/browser-local-bridge/_tunnel",
    })

    client.disconnect()

    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(FakeWebSocket.instances.every(socket => socket.readyState === FakeWebSocket.CLOSED)).toBe(true)
  })

  it("rejects a connection closed before it opens and allows retry", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket)
    vi.stubGlobal("window", { location: { href: "https://example.test/", protocol: "https:" } })
    const client = new BrowserLocalBridgeClient({
      bridgeId: "bridge-id", bridgeToken: "bridge-token", controlUrl: "/control",
      localBaseUrl: "http://127.0.0.1:54345",
    })
    const first = client.connect()
    const duplicate = client.connect()
    expect(duplicate).toBe(first)
    const failure = expect(first).rejects.toMatchObject({ message: "本地浏览器桥接在建立连接前关闭，请重试" })
    FakeWebSocket.instances[0]!.close()
    await failure
    expect(client.state).toBe("disconnected")
    const retry = client.connect()
    FakeWebSocket.instances[1]!.dispatchEvent(new Event("open"))
    await expect(retry).resolves.toBeUndefined()
    expect(client.state).toBe("connected")
  })

  it("preserves the initial connection error and cleans up the failed socket", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket)
    vi.stubGlobal("window", { location: { href: "https://example.test/", protocol: "https:" } })
    const client = new BrowserLocalBridgeClient({
      bridgeId: "bridge-id", bridgeToken: "bridge-token", controlUrl: "/control",
      localBaseUrl: "http://127.0.0.1:54345",
    })
    const error = new Event("error")
    const connecting = client.connect()
    const failure = expect(connecting).rejects.toMatchObject({ cause: error })
    FakeWebSocket.instances[0]!.dispatchEvent(error)
    await failure
    expect(client.state).toBe("disconnected")
    expect(FakeWebSocket.instances[0]!.readyState).toBe(FakeWebSocket.CLOSED)
  })

  it("keeps the local HTTP error details out of the remote response and credential-bearing logs", async () => {
    const error = new Error("transport failed with bridge-token at https://local/?access_token=private-access-token")
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const send = vi.fn()
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error))
    const client = new BrowserLocalBridgeClient({
      bridgeId: "bridge-id", bridgeToken: "bridge-token", controlUrl: "/control",
      localBaseUrl: "http://127.0.0.1:54345",
    })
    const state = client as unknown as {
      controlSocket: {send: typeof send}
      handleHttpRequest(message: import("./protocol").HttpRequestMessage): Promise<void>
    }
    state.controlSocket = { send }
    await state.handleHttpRequest({
      type: "http.request", requestId: "request-1", method: "GET", path: "/",
      headers: {}, bodyBase64: "",
    })
    const response = JSON.parse(send.mock.calls[0]![0])
    expect(response.status).toBe(502)
    expect(JSON.parse(Buffer.from(response.bodyBase64, "base64").toString("utf-8"))).toEqual({
      message: "本地请求失败，请检查本地浏览器桥接服务",
    })
    expect(log.mock.calls[0]![1]).toContain("transport failed")
    expect(log.mock.calls[0]![1]).not.toMatch(/bridge-token|private-access-token/)
  })

  it("does not expose a malformed BitBrowser response body in diagnostics", async () => {
    const privateBody = "private-local-browser-token"
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const send = vi.fn()
    vi.stubGlobal("window", { location: { origin: "https://example.test" } })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(privateBody)))
    const client = new BrowserLocalBridgeClient({
      bridgeId: "bridge-id", bridgeToken: "bridge-token", controlUrl: "/control",
      localBaseUrl: "http://127.0.0.1:54345", adapter: new BitBrowserAdapter(),
    })
    const state = client as unknown as {
      controlSocket: {send: typeof send}
      handleHttpRequest(message: import("./protocol").HttpRequestMessage): Promise<void>
    }
    state.controlSocket = { send }
    await state.handleHttpRequest({
      type: "http.request", requestId: "request-1", method: "POST", path: "/browser/open",
      headers: {}, bodyBase64: Buffer.from("{}").toString("base64"),
    })
    const response = JSON.parse(send.mock.calls[0]![0])
    expect(response.status).toBe(502)
    expect(Buffer.from(response.bodyBase64, "base64").toString("utf-8")).not.toContain(privateBody)
    expect(log.mock.calls[0]![1]).toContain("SyntaxError: Invalid JSON")
    expect(log.mock.calls[0]![1]).not.toContain(privateBody)
  })
})
