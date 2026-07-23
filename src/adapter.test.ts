import { describe, expect, it, vi } from "vitest"
import { BitBrowserAdapter } from "./adapter"
import type { HttpRequestMessage } from "./protocol"

describe("BitBrowserAdapter", () => {
  it("uses the exact page origin for the CDP allow list", () => {
    vi.stubGlobal("window", { location: { origin: "https://manage.example.com" } })
    const adapter = new BitBrowserAdapter()
    const request = requestMessage("/browser/open")
    const result = adapter.transformRequest(
      request,
      new TextEncoder().encode(JSON.stringify({ args: ["--start-maximized", "--remote-allow-origins=*"] })),
    )
    const payload = JSON.parse(new TextDecoder().decode(result)) as { args: string[] }

    expect(payload.args).toEqual([
      "--start-maximized",
      "--remote-allow-origins=https://manage.example.com",
    ])
  })

  it("replaces the local CDP address with a bridge tunnel", () => {
    const adapter = new BitBrowserAdapter()
    const body = new TextEncoder().encode(JSON.stringify({
      success: true,
      data: { ws: "ws://127.0.0.1:9222/devtools/browser/1" },
    }))
    const result = adapter.transformResponse(
      requestMessage("/browser/open"),
      new Response(body, { status: 200 }),
      body,
      {
        serverOrigin: "https://manage.example.com",
        createTunnelUrl: localUrl => `wss://manage.example.com/tunnel?local=${encodeURIComponent(localUrl)}`,
      },
    )
    const payload = JSON.parse(new TextDecoder().decode(result)) as { data: { ws: string } }

    expect(payload.data.ws).toContain("wss://manage.example.com/tunnel")
  })
})

function requestMessage(path: string): HttpRequestMessage {
  return {
    type: "http.request",
    requestId: "request-id",
    method: "POST",
    path,
    headers: {},
    bodyBase64: "",
  }
}
