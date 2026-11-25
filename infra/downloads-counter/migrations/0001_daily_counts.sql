-- Daily counters only. No IP, no user agent, no identifiers (#124).
CREATE TABLE IF NOT EXISTS daily_counts (
  day      TEXT    NOT NULL, -- UTC, YYYY-MM-DD
  kind     TEXT    NOT NULL, -- download | update | check | manifest
  platform TEXT    NOT NULL, -- macos-arm64 | macos-x64 | windows-msi | windows-nsis | linux-appimage | linux-deb | unknown | -
  version  TEXT    NOT NULL, -- e.g. v0.2.10, or - for latest.json
  hits     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, platform, version)
);
