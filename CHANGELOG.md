# Changelog

## [14.0.0] - 2026-12-26

### Added

- Cache private media in memory, clear it on world exit and let GMs clear connected clients' module caches.
- Let GMs configure multiple repository, file and HTTPS sources in module settings.
- Deliver private media through signed S3 reads, temporary GitHub and Dropbox links or chunked transfers from the GM. Keep provider tokens and secret keys in the GM tab.
- Apply Foundry media checks to all private sources, recheck pending grants and reset connected caches on credential replacement.
- Give Amazon S3, MinIO and Cloudflare R2 separate provider entries and signing region settings. Preserve existing S3 configurations.
- Initialize External Assets Viewer in Foundry VTT 14 and expose readiness and status to macros.
- Provide client debug settings in English and Italian.
- Support local builds and installable module archives.
