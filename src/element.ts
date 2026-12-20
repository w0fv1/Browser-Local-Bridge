import { BitBrowserAdapter, TransparentAdapter } from "./adapter"
import { BrowserLocalBridgeClient, BridgeConnectionError, bridgeDiagnostic, type BridgeState } from "./client"

export class W0fv1BrowserLocalBridgeElement extends HTMLElement {
  private client: BrowserLocalBridgeClient | undefined
  private readonly button = document.createElement("button")
  private readonly status = document.createElement("span")

  constructor() {
    super()
    const root = this.attachShadow({ mode: "open" })
    const style = document.createElement("style")
    style.textContent = `
      :host { display: block; font: inherit; color: inherit; }
      .bridge { display: flex; align-items: center; gap: .75rem; padding: 1rem; border: 1px solid rgba(128,128,128,.25); border-radius: .75rem; }
      button { border: 0; border-radius: .5rem; padding: .65rem 1rem; color: white; background: #1676f3; cursor: pointer; font: inherit; font-weight: 600; }
      button[data-connected] { background: #697386; }
      span { color: #697386; }
    `
    const wrapper = document.createElement("div")
    wrapper.className = "bridge"
    this.button.type = "button"
    this.button.textContent = "建立连接"
    this.status.textContent = "尚未连接"
    wrapper.append(this.button, this.status)
    root.append(style, wrapper)
    this.button.addEventListener("click", () => void this.toggle())
  }

  disconnectedCallback(): void {
    this.client?.disconnect()
  }

  async connect(): Promise<void> {
    if (this.client?.state === "connected") {
      return
    }
    if (this.client?.state === "connecting") {
      return this.client.connect()
    }
    let adapter = new TransparentAdapter()
    if (this.getAttribute("adapter") === "bitbrowser") {
      adapter = new BitBrowserAdapter()
    }
    this.client = new BrowserLocalBridgeClient({
      bridgeId: this.requiredAttribute("bridge-id"),
      bridgeToken: this.requiredAttribute("bridge-token"),
      controlUrl: this.requiredAttribute("control-url"),
      localBaseUrl: this.requiredAttribute("local-base-url"),
      adapter,
    })
    this.client.addEventListener("state-change", event => {
      this.renderState((event as CustomEvent<BridgeState>).detail)
    })
    await this.client.connect()
    this.dispatchEvent(new CustomEvent("bridge-connected", {
      detail: { id: this.client.id },
      bubbles: true,
      composed: true,
    }))
  }

  disconnect(): void {
    this.client?.disconnect()
    this.client = undefined
  }

  private async toggle(): Promise<void> {
    if (this.client?.state === "connected") {
      this.disconnect()
      return
    }
    try {
      await this.connect()
    } catch (error) {
      console.error("Local bridge connection failed", bridgeDiagnostic(error, this.getAttribute("bridge-token") ?? ""))
      this.status.textContent = error instanceof BridgeConnectionError ? error.message : "本地浏览器桥接连接失败，请检查配置后重试"
    }
  }

  private renderState(state: BridgeState): void {
    const connected = state === "connected"
    this.button.disabled = state === "connecting"
    this.button.textContent = "建立连接"
    if (connected) {
      this.button.textContent = "断开连接"
    }
    this.button.toggleAttribute("data-connected", connected)
    if (state === "connecting") {
      this.status.textContent = "正在连接"
    } else {
      this.status.textContent = "尚未连接"
      if (connected) {
        this.status.textContent = `已连接 · ${this.client?.id ?? ""}`
      }
    }
  }

  private requiredAttribute(name: string): string {
    const value = this.getAttribute(name)
    if (value === null || value.trim().length === 0) {
      throw new BridgeConnectionError(`缺少 ${name}`)
    }
    return value
  }
}

if (!customElements.get("w0fv1-browser-local-bridge")) {
  customElements.define("w0fv1-browser-local-bridge", W0fv1BrowserLocalBridgeElement)
}
