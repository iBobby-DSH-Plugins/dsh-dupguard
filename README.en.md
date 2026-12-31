# Repetition Guard

[简体中文](README.md) · English

Catch loops in text and tool arguments, stop runaway generation and inject recovery guidance as plugin context in the next step. It does not count as user input.

Verified with DSH 0.4.0-rc.2 in an isolated Web profile, including output detection and Host streaming protocol tests. Desktop testing is pending.

Plugin Node.js range `>=20`

## Install and use

In DSH Desktop, open Plugins → Add plugin → Git repository and paste this URL. Quit and reopen DSH after installation.

```text
https://github.com/iBobby-DSH-Plugins/dsh-dupguard.git
```

Protection starts automatically. Install only one version because this fork shares its namespace with upstream. To customize it, edit the active profile’s `cordis.patch.yml`.

```yaml
- id: dupguard
  config:
    monitorToolArguments: true
    whitespaceRun: 200
```

## About this fork

Tool arguments are checked by default. A run of 200 invisible characters also triggers a stop. Merge these settings into any existing `dupguard` entry. Detection is local. Stop logs can contain output excerpts.

A replay of 158,542 blocks caught 26 of 28 incidents with no observed false positives on normal blocks in that sample.

[Thresholds and configuration](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/docs/guard.en.md) · [Replay data (Chinese)](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/docs/guard.zh.md) · [History](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/CHANGELOG.md)

## Sources and licensing

Based on [zqh260619/dsh-dupguard](https://github.com/zqh260619/dsh-dupguard) · [MIT](LICENSE)
