import type { HttpRequestMessage } from "./protocol"

export interface AdapterContext {
  readonly serverOrigin: string
  createTunnelUrl(localUrl: string): string
}

export interface LocalBridgeAdapter {
  transformRequest(request: HttpRequestMessage, body: Uint8Array): Uint8Array
  transformResponse(request: HttpRequestMessage, response: Response, body: Uint8Array, context: AdapterContext): Uint8Array
}

export class TransparentAdapter implements LocalBridgeAdapter {
  transformRequest(_request: HttpRequestMessage, body: Uint8Array): Uint8Array {
    return body
  }

  transformResponse(
    _request: HttpRequestMessage,
    _response: Response,
    body: Uint8Array,
    _context: AdapterContext,
  ): Uint8Array {
    return body
  }
}

export class BitBrowserAdapter implements LocalBridgeAdapter {
  transformRequest(request: HttpRequestMessage, body: Uint8Array): Uint8Array {
    if (request.path.split("?")[0] !== "/browser/open") {
      return body
    }
    const payload = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>
    let args: string[] = []
    if (Array.isArray(payload.args)) {
      args = payload.args.filter((value): value is string => typeof value === "string")
    }
    const originArgument = `--remote-allow-origins=${window.location.origin}`
    payload.args = [...args.filter(value => !value.startsWith("--remote-allow-origins=")), originArgument]
    return new TextEncoder().encode(JSON.stringify(payload))
  }

  transformResponse(
    request: HttpRequestMessage,
    response: Response,
    body: Uint8Array,
    context: AdapterContext,
  ): Uint8Array {
    if (request.path.split("?")[0] !== "/browser/open" || !response.ok) {
      return body
    }
    const payload = JSON.parse(new TextDecoder().decode(body)) as {
      data?: { ws?: unknown }
    }
    if (typeof payload.data?.ws !== "string" || payload.data.ws.length === 0) {
      return body
    }
    payload.data.ws = context.createTunnelUrl(payload.data.ws)
    return new TextEncoder().encode(JSON.stringify(payload))
  }
}
