---
"@plaisolutions/app-client": patch
---

`usePlaiHost` asks the PLai dashboard for the session token on mount when the iframe URL has none: the dashboard no longer puts the token in the URL and sends it only as `host:token`. The README describes this flow.
