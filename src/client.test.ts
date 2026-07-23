import { afterEach, describe, expect, it, vi } from "vitest"
import { BrowserLocalBridgeClient } from "./client"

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
})
