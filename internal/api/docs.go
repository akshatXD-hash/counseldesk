package api

const docsHTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>E2 Engine API Docs</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 920px; margin: 40px auto; padding: 0 20px; color: #1a1a1a; line-height: 1.5; }
  h1 { margin-bottom: 4px; }
  p.sub { color: #555; margin-top: 0; }
  table { width: 100%; border-collapse: collapse; margin: 24px 0; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  th { background: #f7f7f7; font-weight: 600; }
  code { background: #f3f3f3; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
  pre { background: #f7f7f7; padding: 14px; border-radius: 6px; overflow-x: auto; }
</style>
</head>
<body>
  <h1>E2: Worker Pool &amp; Concurrency Engine</h1>
  <p class="sub">REST API Reference &middot; Unified JSON Envelope: <code>{ success, data, error }</code></p>

  <table>
    <thead>
      <tr><th>Method</th><th>Path</th><th>Description</th></tr>
    </thead>
    <tbody>
      <tr><td><code>GET</code></td><td><code>/health</code></td><td>Service liveness check</td></tr>
      <tr><td><code>GET</code></td><td><code>/api/v1/rounds</code></td><td>Status summary for rounds 1..3</td></tr>
      <tr><td><code>POST</code></td><td><code>/api/v1/rounds/{n}/start</code></td><td>Start allocation round (<code>n</code> = 1, 2, or 3). Returns <code>202</code></td></tr>
      <tr><td><code>GET</code></td><td><code>/api/v1/rounds/{n}</code></td><td>Live round status (<code>NOT_STARTED</code>, <code>RUNNING</code>, <code>COMPLETED</code>, <code>FAILED</code>, <code>CANCELLED</code>)</td></tr>
      <tr><td><code>POST</code></td><td><code>/api/v1/rounds/{n}/cancel</code></td><td>Cancel running round <code>n</code></td></tr>
      <tr><td><code>GET</code></td><td><code>/api/v1/rounds/{n}/results?offset=0&amp;limit=100</code></td><td>Paginated student outcomes</td></tr>
      <tr><td><code>POST</code></td><td><code>/api/v1/seats/release</code></td><td>Release seat (<code>{ studentId, round, poolId }</code>)</td></tr>
      <tr><td><code>POST</code></td><td><code>/api/v1/seats/upgrade</code></td><td>Upgrade seat (<code>{ studentId, round, oldPool, newPool }</code>)</td></tr>
      <tr><td><code>GET</code></td><td><code>/api/v1/jobs/failed</code></td><td>Permanent job failures after retries</td></tr>
    </tbody>
  </table>

  <h3>Response Envelope</h3>
  <pre>{
  "success": true,
  "data": { ... },
  "error": null
}</pre>
</body>
</html>`
