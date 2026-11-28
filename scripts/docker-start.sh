#!/usr/bin/env bash
set -euo pipefail
cd /quire
scripts/local-up.sh
cd app
VITE_NETWORK=local VITE_LOCAL_RPC="${PUBLIC_RPC:-http://localhost:8545}" npx vite build
echo "Quire is ready on http://localhost:8080  (chain RPC ${PUBLIC_RPC:-http://localhost:8545})"
exec npx vite preview --host 0.0.0.0 --port 8080 --strictPort
