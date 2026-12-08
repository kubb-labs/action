---
'@kubb-labs/action': minor
---

Make the `token` input optional. Without it, the action swaps the run's GitHub Actions ID token for a one-hour CI key at Kubb Studio, so a repository added in Studio needs no `KUBB_TOKEN` secret. The job needs the permission `id-token: write`.
