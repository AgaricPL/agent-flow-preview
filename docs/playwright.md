# Record evidence with Playwright

Use `agentflow capture` for a trusted local app with disposable test data. Start the app separately, then run capture from the project directory while the Agent Flow run is active. The command uses a new browser session and saves the results locally.

## Setup

Run `agentflow doctor`. Capture resolves the optional `playwright` package from the plugin first, then the current project. Use Playwright 1.48 or later for [WebSocket routing](https://playwright.dev/docs/api/class-browsercontext#browser-context-route-web-socket). In a source checkout, `npm ci` installs the pinned package. For a project without Playwright, install it once in the project.

```powershell
npm install --save-dev playwright
npx playwright install chromium
```

A system Chrome or Edge installation on Windows can also run the scenario. Video needs Playwright's FFmpeg binary. If it is missing, run `npx playwright install ffmpeg` in the same environment as capture. See [Playwright browsers](https://playwright.dev/docs/browsers).

## Verify a search

Save a UTF-8 file named `search.json`. Adapt the URL and selectors to the test page.

```json
{
  "url": "http://127.0.0.1:8000/orders",
  "mask": ["[data-private]"],
  "steps": [
    { "action": "visible", "selector": "#search" },
    { "action": "screenshot" },
    { "action": "fill", "selector": "#search", "value": "252" },
    { "action": "click", "selector": "#submit" },
    { "action": "text", "selector": "#result", "value": "Order 252" }
  ]
}
```

Use the full `run_id` returned by `flow_start`.

```powershell
agentflow capture "<project>/<run-id>" .\search.json
```

- `visible` waits for the selected element to become visible. `text` checks its exact, case-sensitive text. End with one of these assertions. A final `screenshot` is optional.
- A successful run saves a full-page PNG automatically. Add `screenshot` for intermediate states. The viewport is 1440 × 900.
- The URL must use HTTP or HTTPS on `localhost`, `127.0.0.1` or `[::1]`. Capture blocks cross-origin resources, redirects, service workers and WebSockets. For login flows, streaming responses, multiple origins or custom assertions, use the project's Playwright suite and register its evidence directly.

## Video and troubleshooting

To record a demo, remove `mask` and add `"testData": true, "video": true` at the top level. The [video is finalized when the browser context closes](https://playwright.dev/docs/videos). Set `"traceOnFailure": true` to keep a trace ZIP only on failure.

Password fields and selectors in `mask` are hidden on screenshots. Review the resulting images since a selector can miss a value displayed elsewhere. Videos and traces may contain typed data, page contents, headers and network traffic. Both require `testData` set to true and reject explicit screenshot masks. Never enter private credentials or run these captures against real customer data.

## Attach to a goal

The JSON result contains `ok`, the count of successful `assertions`, and `artifacts` with absolute `source` paths. Files are staged in `<AGENTFLOW_HOME>/staging/<project>/<run-id>/capture-…/` with a separate `result.json`. Each attempt gets its own directory.

On success, inspect the output and send `flow_evidence` the `run_id`, a unique `id`, the matching `criterionId`, a short `label`, and the artifact's `kind` and `source`. Register artifacts individually. Registered evidence is copied to the feature archive and checked again before completion.

On failure, the CLI exits with a nonzero status. Use any error screenshot and trace for diagnosis. Do not mark the criterion as passed. Fix the issue and capture again.

To exercise capture in a source checkout, run `node scripts/capture-smoke.js`. It starts a temporary local site and checks assertions, masking, video, a failing step and evidence registration.
