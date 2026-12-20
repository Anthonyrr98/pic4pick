"""Exercise both release guards without using or changing any local configuration."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

scripts = Path(__file__).resolve().parent
flag = "PIC4PICK_INTERNAL_MAP_PREVIEW"
env = {key: value for key, value in os.environ.items() if not key.startswith("PIC4PICK_")}
preview_env = {**env, flag: "1"}
result = subprocess.run(["node", str(scripts / "prepare.mjs"), "production"],
                        env=preview_env, capture_output=True, text=True, encoding="utf-8")
assert result.returncode != 0 and flag in result.stderr, "production must reject preview before loading configuration"

with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    (root / "ClientConfig.json").write_text(json.dumps({"environment": "production"}), encoding="utf-8")
    (root / "PublicMapConfig.json").write_text(json.dumps({
        "VITE_AMAP_WEB_KEY": "fixture", "VITE_AMAP_SECURITY_JS_CODE": "fixture"
    }), encoding="utf-8")
    command = [sys.executable, str(scripts / "check-client-config.py"), "production", directory]
    for html, environment, allowed in [
        (None, env, False),
        ("<html>map</html>", preview_env, False),
        ("<style>/* PIC4PICK_INTERNAL_MAP_PREVIEW */</style>", env, False),
        (":is(.mapboxgl-ctrl-logo,.maplibregl-ctrl-logo,.amap-logo){display:none!important}", env, False),
        (".mapbox-discovery .mapboxgl-ctrl-attrib {display: none !important}", env, False),
        ("<html>map</html>", env, True),
    ]:
        if html is not None:
            (root / "GalleryMap.html").write_text(html, encoding="utf-8")
        result = subprocess.run(command, env=environment, capture_output=True)
        assert (result.returncode == 0) == allowed, (html, result.stderr)
print("Production guard checks passed for preview mode, missing, current and legacy map bundles.")
