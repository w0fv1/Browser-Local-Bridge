import type { LocalBridgeAdapter } from "./adapter"
import { TransparentAdapter } from "./adapter"
import { decodeBase64, encodeBase64 } from "./encoding"
import type { HeaderMap, HttpRequestMessage, HttpResponseMessage, OpenTunnelMessage, ServerMessage } from "./protocol"

export interface BrowserLocalBridgeOptions {
  bridgeId: string
  bridgeToken: string
  controlUrl: string
  localBaseUrl: string
  adapter?: LocalBridgeAdapter
}

export type BridgeState = "disconnected" | "connecting" | "connected"

export class BrowserLocalBridgeClient extends EventTarget {
  private readonly options: BrowserLocalBridgeOptions
  private readonly adapter: LocalBridgeAdapter
  private readonly localTunnelUrls = new Map<string, string>()
  private readonly tunnelSockets = new Set<WebSocket>()
  private controlSocket: WebSocket | undefined
  private stateValue: BridgeState = "disconnected"

  constructor(options: BrowserLocalBridgeOptions) {
    super()
    this.options = options
    this.adapter = options.adapter ?? new TransparentAdapter()
  }

  get id(): string {
    return this.options.bridgeId
  }

  get state(): BridgeState {
    return this.stateValue
  }

  connect(): Promise<void> {
    if (this.controlSocket !== undefined) {
      return Promise.resolve()
    }
    this.setState("connecting")
    const url = new URL(this.options.controlUrl, window.location.href)
    url.protocol = "ws:"
    if (window.location.protocol === "https:") {
      url.protocol = "wss:"
    }
    url.searchParams.set("bridgeId", this.options.bridgeId)
    url.searchParams.set("token", this.options.bridgeToken)
    const socket = new WebSocket(url)
    this.controlSocket = socket
    return new Promise((resolve, reject) => {
      socket.addEventListener("open", () => {
        this.setState("connected")
        resolve()
      }, { once: true })
      socket.addEventListener("error", () => {
        reject(new Error("无法建立本地浏览器桥接控制通道"))
      }, { once: true })
      socket.addEventListener("message", event => {
        void this.handleMessage(String(event.data))
      })
      socket.addEventListener("close", () => {
        if (this.controlSocket === socket) {
          this.controlSocket = undefined
          this.setState("disconnected")
        }
      })
    })
  }

  disconnect(): void {
    const socket = this.controlSocket
    this.controlSocket = undefined
    socket?.close(1000, "client disconnect")
    this.tunnelSockets.forEach(tunnelSocket => {
      if (tunnelSocket.readyState === WebSocket.CONNECTING || tunnelSocket.readyState === WebSocket.OPEN) {
        tunnelSocket.close(1000, "client disconnect")
      }
    })
    this.tunnelSockets.clear()
    this.localTunnelUrls.clear()
    this.setState("disconnected")
  }

  private async handleMessage(payload: string): Promise<void> {
    const message = JSON.parse(payload) as ServerMessage
    if (message.type === "http.request") {
      await this.handleHttpRequest(message)
      return
    }
    this.openTunnel(message)
  }

  private async handleHttpRequest(message: HttpRequestMessage): Promise<void> {
    let responseMessage: HttpResponseMessage
    try {
      const localUrl = this.resolveLocalUrl(message.path)
      const requestBody = this.adapter.transformRequest(message, decodeBase64(message.bodyBase64))
      const requestInit: RequestInit = {
        method: message.method,
        headers: this.toFetchHeaders(message.headers),
        redirect: "error",
      }
      if (this.supportsBody(message.method)) {
        requestInit.body = requestBody as Uint8Array<ArrayBuffer>
      }
      const response = await fetch(localUrl, requestInit)
      const responseBody = new Uint8Array(await response.arrayBuffer())
      const body = this.adapter.transformResponse(message, response, responseBody, {
        serverOrigin: window.location.origin,
        createTunnelUrl: localTarget => this.createTunnelUrl(localTarget),
      })
      responseMessage = {
        type: "http.response",
        requestId: message.requestId,
        status: response.status,
        headers: this.fromFetchHeaders(response.headers),
        bodyBase64: encodeBase64(body),
      }
    } catch (error) {
      console.error("Local bridge HTTP request failed", error)
      let messageText = String(error)
      if (error instanceof Error) {
        messageText = error.message
      }
      responseMessage = {
        type: "http.response",
        requestId: message.requestId,
        status: 502,
        headers: { "content-type": ["application/json"] },
        bodyBase64: encodeBase64(new TextEncoder().encode(JSON.stringify({ message: messageText }))),
      }
    }
    this.controlSocket?.send(JSON.stringify(responseMessage))
  }

  private createTunnelUrl(localTarget: string): string {
    const tunnelId = crypto.randomUUID()
    this.localTunnelUrls.set(tunnelId, localTarget)
    const url = new URL("/browser-local-bridge/_tunnel", window.location.origin)
    url.protocol = "ws:"
    if (window.location.protocol === "https:") {
      url.protocol = "wss:"
    }
    url.searchParams.set("bridgeId", this.options.bridgeId)
    url.searchParams.set("tunnelId", tunnelId)
    url.searchParams.set("side", "consumer")
    url.searchParams.set("token", this.options.bridgeToken)
    return url.toString()
  }

  private openTunnel(message: OpenTunnelMessage): void {
    const localUrl = this.localTunnelUrls.get(message.tunnelId)
    if (localUrl === undefined) {
      return
    }
    this.localTunnelUrls.delete(message.tunnelId)
    const local = new WebSocket(localUrl)
    const provider = new WebSocket(message.providerUrl)
    this.tunnelSockets.add(local)
    this.tunnelSockets.add(provider)
    local.binaryType = "arraybuffer"
    provider.binaryType = "arraybuffer"
    const localQueue: Array<string | ArrayBuffer | Blob> = []
    const providerQueue: Array<string | ArrayBuffer | Blob> = []
    let localQueueBytes = 0
    let providerQueueBytes = 0
    local.addEventListener("message", event => {
      if (provider.readyState === WebSocket.OPEN) {
        provider.send(event.data)
      } else {
        providerQueueBytes += this.payloadBytes(event.data)
        if (providerQueueBytes > 4 * 1024 * 1024) {
          local.close(1009, "pending data limit")
          provider.close(1009, "pending data limit")
          return
        }
        providerQueue.push(event.data)
      }
    })
    provider.addEventListener("message", event => {
      if (local.readyState === WebSocket.OPEN) {
        local.send(event.data)
      } else {
        localQueueBytes += this.payloadBytes(event.data)
        if (localQueueBytes > 4 * 1024 * 1024) {
          local.close(1009, "pending data limit")
          provider.close(1009, "pending data limit")
          return
        }
        localQueue.push(event.data)
      }
    })
    local.addEventListener("open", () => {
      localQueue.splice(0).forEach(value => local.send(value))
      localQueueBytes = 0
    })
    provider.addEventListener("open", () => {
      providerQueue.splice(0).forEach(value => provider.send(value))
      providerQueueBytes = 0
    })
    local.addEventListener("close", () => {
      this.tunnelSockets.delete(local)
      if (provider.readyState === WebSocket.CONNECTING || provider.readyState === WebSocket.OPEN) {
        provider.close()
      }
    })
    provider.addEventListener("close", () => {
      this.tunnelSockets.delete(provider)
      if (local.readyState === WebSocket.CONNECTING || local.readyState === WebSocket.OPEN) {
        local.close()
      }
    })
  }

  private resolveLocalUrl(path: string): URL {
    if (!path.startsWith("/") || path.startsWith("//")) {
      throw new Error("本地请求路径无效")
    }
    const base = new URL(this.options.localBaseUrl)
    const resolved = new URL(path, `${base.origin}/`)
    if (resolved.origin !== base.origin) {
      throw new Error("本地请求不能离开配置的地址")
    }
    return resolved
  }

  private toFetchHeaders(headers: HeaderMap): Headers {
    const result = new Headers()
    Object.entries(headers).forEach(([name, values]) => values.forEach(value => result.append(name, value)))
    return result
  }

  private fromFetchHeaders(headers: Headers): HeaderMap {
    const result: HeaderMap = {}
    headers.forEach((value, name) => {
      result[name] = [value]
    })
    return result
  }

  private supportsBody(method: string): boolean {
    return method !== "GET" && method !== "HEAD"
  }

  private payloadBytes(payload: string | ArrayBuffer | Blob): number {
    if (typeof payload === "string") {
      return new TextEncoder().encode(payload).byteLength
    }
    if (payload instanceof Blob) {
      return payload.size
    }
    return payload.byteLength
  }

  private setState(state: BridgeState): void {
    this.stateValue = state
    this.dispatchEvent(new CustomEvent<BridgeState>("state-change", { detail: state }))
  }
}
