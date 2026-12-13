# Security

Please report vulnerabilities privately to support@workstamp.dev, not in public issues.
We reply within a few days. Include steps to reproduce and the version you used.

The recorder runs as a hook in your coding agent. It writes only to `~/.workstamp` and makes
no network requests; if you find otherwise, that is a security bug.
