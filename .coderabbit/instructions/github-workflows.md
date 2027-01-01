# GitHub Workflows Review Guidelines (`.github/workflows/**`)

When reviewing files matching `.github/workflows/**`:

- Enforce least-privilege `GITHUB_TOKEN` permissions at workflow or job level.
- Ensure third-party GitHub Actions are pinned to immutable commit SHAs or verified tags.
- Flag potential script injection risks from untrusted PR metadata (`github.event.pull_request.title`, `body`, `head.ref`, etc.).
