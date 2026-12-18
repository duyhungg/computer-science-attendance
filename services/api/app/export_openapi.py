"""Write openapi.json for the web client: `python -m app.export_openapi`."""

import json
from pathlib import Path

from app.main import app

if __name__ == "__main__":
    out = Path(__file__).resolve().parents[1] / "openapi.json"
    out.write_text(json.dumps(app.openapi(), ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {out}")
