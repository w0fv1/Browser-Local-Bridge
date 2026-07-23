# @w0fv1/browser-local-bridge

浏览器本地 HTTP 与 WebSocket 反向桥接客户端。

```ts
import "@w0fv1/browser-local-bridge/element"
```

```html
<w0fv1-browser-local-bridge
  bridge-id="..."
  bridge-token="..."
  control-url="wss://example.com/browser-local-bridge/_control"
  local-base-url="http://127.0.0.1:54345"
  adapter="bitbrowser"
></w0fv1-browser-local-bridge>
```

服务端通过 `/browser-local-bridge/{bridgeId}` 访问本地 HTTP 服务。连接标识与访问令牌必须分别管理。
