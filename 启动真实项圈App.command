#!/bin/zsh
cd "${0:A:h}"
if /usr/bin/curl -fsS http://127.0.0.1:8767/api/hardware/state >/dev/null 2>&1; then
  open http://127.0.0.1:8767/
  exit 0
fi
if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv || exit 1
  .venv/bin/python -m pip install -r gateway/requirements.txt || exit 1
fi
.venv/bin/python gateway/server.py --open
