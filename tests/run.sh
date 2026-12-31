#!/bin/sh
# Builds the app, serves it and runs one browser test: sh tests/run.sh flow
cd "$(dirname "$0")/.." && npx vite build >/dev/null && (curl -s -o /dev/null localhost:4173 || (npx vite preview --port 4173 >/tmp/prev.log 2>&1 &)); sleep 2; python3 "tests/$1.py"
