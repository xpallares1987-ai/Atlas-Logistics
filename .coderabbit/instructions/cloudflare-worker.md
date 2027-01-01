# Cloudflare Worker Review Guidelines (`cloudflare/**`)

When reviewing files matching `cloudflare/**`:

- Verify zero-trust headers and strict CORS/origin validation.
- Ensure there are no hardcoded secrets, tokens, or internal endpoints.
- Confirm error handlers do not leak stack traces or internal infrastructure topology.
