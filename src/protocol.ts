export type HeaderMap = Record<string, string[]>

export interface HttpRequestMessage {
  type: "http.request"
  requestId: string
  method: string
  path: string
  headers: HeaderMap
  bodyBase64: string
}

export interface OpenTunnelMessage {
  type: "tunnel.open"
  tunnelId: string
  providerUrl: string
}

export type ServerMessage = HttpRequestMessage | OpenTunnelMessage

export interface HttpResponseMessage {
  type: "http.response"
  requestId: string
  status: number
  headers: HeaderMap
  bodyBase64: string
}
