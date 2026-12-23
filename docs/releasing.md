# Releasing

`sh scripts/publish.sh` builds a release on an Apple Silicon Mac. It writes to
`release/`:

- `ShibaTerm-<version>-macos-arm64/` and the same as a `.zip`: the DMG, a README made
  from `release/README.template.md`, dependency lists, the licence
  files, and `SHA256SUMS`;
- `shibaterm.dmg` and `shibaterm.dmg.sha256`: a copy with a stable name.

The version comes from `shiba.toml`. `src/base/version.shiba`, `webview/shiba.toml`
and `gui/package.json` hold the same version, so change all four.

`scripts/bundle-macos.sh` makes `ShibaTerm.app` and the DMG from built programs.
`sh scripts/bundle-macos.sh --self-test` tests it with stub programs.

## Static OpenSSL

The scripts set `SHIBA_STATIC_C=openssl`. The app uses the hardened runtime, which
does not load libraries from Homebrew, so OpenSSL must be linked in.

## Code signing

The default is an ad-hoc signature, which macOS Gatekeeper does not trust. For a
Developer ID build set:

- `CODESIGN_IDENTITY`: the certificate name or its hash;
- `APPLE_NOTARY_PROFILE`: a `notarytool` keychain profile. The script then submits the
  DMG and staples the result.

## Release signature

`release/shibaterm-release.pub` is the public half of a
[minisign](https://jedisct1.github.io/minisign/) key pair. The script signs the
checksums with the secret half, so that a user can check who made a download. While
the public key is in the repository, the script refuses to build without the secret
key. It looks for that key at `~/.config/shibaterm/minisign.key`, or at the path in
`SHIBATERM_MINISIGN_KEY`. The secret key must never be in the repository.

A fork needs its own pair:

```sh
minisign -G -p release/shibaterm-release.pub -s ~/.config/shibaterm/minisign.key
```

## Update check

The app can ask one address once a day whether a newer version exists. The address
is `update_manifest_url` in `gui/shared/runtime-constants.json`. It is a placeholder
on `example.com`, and the check does not run while it is. To use it, set a real
address, add its origin to `CSP` in `src/host/server.shiba`, and copy the JSON file
to `tests/data/shared/`.
