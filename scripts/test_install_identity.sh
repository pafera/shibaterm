#!/bin/sh
# A 40-hex certificate hash must be accepted as CODESIGN_IDENTITY (stubbed `security`).
set -eu
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
hash=0123456789ABCDEF0123456789ABCDEF01234567
printf '#!/bin/sh\necho "  1) %s \\"Developer ID Application: X\\""\n' "$hash" >"$T/security"; chmod +x "$T/security"
{ echo 'set -eu'; sed -n '/^CODESIGN_IDENTITY_EXPLICIT=0/,/^# --timestamp=none/p' scripts/install-macos.sh; echo 'echo "$IDENTITY"'; } >"$T/block.sh"
got=$(PATH=$T:$PATH CODESIGN_IDENTITY=$hash sh "$T/block.sh" 2>/dev/null) || got=refused
[ "$got" = "$hash" ] || { echo "test_install_identity: hash identity gave '$got'" >&2; exit 1; }
