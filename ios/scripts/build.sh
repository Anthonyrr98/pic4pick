#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
configuration="${2:-debug}"
if [[ "$configuration" != debug && "$configuration" != release ]]; then
    echo 'Configuration must be debug or release.' >&2
    exit 2
fi
if [[ -f "$HOME/.local/share/swiftly/env.sh" ]]; then
    source "$HOME/.local/share/swiftly/env.sh"
fi
expected_environment=staging
if [[ "$configuration" == release ]]; then expected_environment=production; fi
python3 scripts/check-client-config.py "$expected_environment" Sources/Pic4Pick/Resources
bash scripts/check-offline.sh
case "${1:-build}" in
    install)
        source /mnt/g/Ai/xcode/apple-relay.env
        xtool dev run --usb --configuration "$configuration"
        ;;
    ipa)
        xtool dev build --sign --ipa --configuration "$configuration"
        ;;
    build)
        xtool dev build --configuration "$configuration"
        ;;
    *)
        echo 'Usage: bash scripts/build.sh [build|install|ipa] [debug|release]' >&2
        exit 2
        ;;
esac
