# RateHawk Sandbox Phase 2 Test Report

Date: 2026-12-04

## Results

- **Sandbox connectivity:** Passed. The official sandbox host was reached over HTTPS, and the user subsequently confirmed a successful overview response using the configured sandbox credentials.
- **Authentication with configured project credentials:** Passed. The returned RateHawk payload had `status: "ok"`.
- **Invalid-credential handling:** Passed. A real overview request using deliberately invalid test credentials received HTTP **401** from RateHawk. The local route returned HTTP **502** with `RATEHAWK_AUTH_FAILED` and did not expose the upstream response body or credentials.
- **Health endpoint:** Passed. `GET /api/health` returned HTTP **200** and `status: ok`.
- **Missing-credential handling:** Passed. `GET /api/ratehawk/overview` returned HTTP **503** with `RATEHAWK_NOT_CONFIGURED` when credentials were blank.
- **Timeout handling:** Passed. With a 10 ms timeout against the real sandbox, the route returned HTTP **504** with `RATEHAWK_TIMEOUT`.
- **CORS:** Passed. The configured Ozoneline HTTPS origin received the allow-origin header; an unrelated origin did not.
- **Permitted endpoint count:** **40** (confirmed from the local API response at `data.total`).
- **Unsupported endpoints or other errors:** No additional errors appeared in the successful response excerpt. The full list is available from the local overview route. No mock responses were used.

## Next verification step

To display the endpoint count in PowerShell, request the local API and read `data.total`:

```powershell
$result = Invoke-RestMethod "http://localhost:3000/api/ratehawk/overview"
$result.data.total
```
