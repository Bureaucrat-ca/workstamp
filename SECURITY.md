# Security

Please report vulnerabilities privately to support@workstub.dev, not in public issues.
We reply within a few days. Include steps to reproduce and the version you used.

The recorder (`hooks/record.sh`, or `hooks/record.ps1` on Windows without sh) runs as a hook in your coding agent. It writes only to
`~/.workstub` and never sends anything over the network itself. For Workstub Professional
accounts with clients set up, it starts `workstub deliver` in the background when a session
starts; that sends only documents that are due, to the account's email address and to client
addresses you configured. If you find the recorder sending anything else, or storing prompts,
file contents or secrets, that is a security bug.

Release binaries are built by GitHub Actions from the tagged source and listed with their
SHA256 sums in `SHA256SUMS`; the launchers (`bin/workstub`, `bin/workstub.ps1`) and `install.sh` check them before running anything.
