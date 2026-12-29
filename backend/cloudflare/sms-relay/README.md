# SMS India Hub relay

The Worker is deployed at `https://sms-relay.ankitrana2801.workers.dev`.
Its allowlist contains the production backend's IPv4 and IPv6 addresses
observed on 2026-12-29. Recheck both addresses after server or network changes. Keep
Worker logs and traces disabled because the upstream query contains the SMS
API key and OTP.

From the backend server, request the Worker path with `curl -4` and `curl -6`
without query parameters. Each available address should receive
`Failed#Parameter Missing` after allowlisting. A browser outside the allowlist
should receive `Forbidden:`. These checks send no SMS.

Set the backend's `SMS_INDIA_HUB_URL` to the Worker's base URL only after those
checks pass. The backend appends `/vendorsms/pushsms.aspx` itself. Keep
`USE_REAL_SMS=true`, `USE_MOCK_OTP=false`, and `NODE_ENV=production` on the
production backend. The SMS provider credentials remain on the backend and
must never be added to Worker source or this repository.
