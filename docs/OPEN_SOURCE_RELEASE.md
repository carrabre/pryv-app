# Open-source release checklist

The repository is public on GitHub, but it is not open source: it has no license. It holds its
full history. The first plan was to publish a single clean commit instead.

The owner still has to:

- [ ] Decide whether the full history stays public. If not, publish one clean commit and remove the old
      branches, tags and pull-request refs.
- [ ] Select an OSI-approved software license and add its canonical `LICENSE` text. Until then,
      no page may call this app open source.
- [ ] Confirm the copyright holder and contributor authorization.
- [ ] Decide the policy for use of the project name and trademarks.
- [ ] Re-run the dependency-license inventory for the final lockfiles
      ([notices](../THIRD_PARTY_NOTICES.md)).
- [ ] Enable private vulnerability reporting, secret scanning, push protection,
      branch protection, and dependency alerts.
- [ ] Review external issues, pull requests, CI logs, artifacts, releases, packages,
      caches, forks, and old clones for content that was removed from Git.
- [ ] Rotate or restrict any public client identifier that should not remain tied to
      the private project.
