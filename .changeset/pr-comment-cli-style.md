---
'@kubb-labs/action': minor
---

The snapshot comment uses the words of `kubb generate`: "2 added · 1 modified · 1 deleted", and Added, Modified, and Deleted in the file table. When a snapshot fails with a Kubb CLI that prints its diagnostics, the comment shows each one in the rows `kubb generate` prints, under a caution box: the code and message, then `at`, `why`, `fix`, and a docs link. The end of the log moves into a collapsed section. With an older CLI the comment shows the log as before.
