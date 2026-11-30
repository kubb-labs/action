---
'@kubb-labs/action': minor
---

The snapshot comment uses GitHub Markdown and the words of `kubb generate`. One table compares the snapshot with the base branch and the previous snapshot: "1 added · 2 modified · 1 deleted". Each file list is a collapsed `diff` block that GitHub colors green for added, orange for modified, and red for deleted. When a snapshot fails with a Kubb CLI that prints its diagnostics, each diagnostic is a GitHub alert, red for an error and yellow for a warning, with its `at`, `why`, `fix`, and docs rows. The end of the log moves into a collapsed section. With an older CLI the comment shows the log as before.
