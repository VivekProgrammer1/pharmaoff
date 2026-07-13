#!/bin/bash

# Default UI URL if not provided
TARGET_URL=${UI_URL:-"http://localhost:5000"}

echo "[VDI Browser] Starting Chromium browser pointing to: ${TARGET_URL}"

# Wait a second for VNC and X11 to initialize
sleep 2

# Launch Chromium with VDI-friendly configurations
exec chromium-browser \
    --no-sandbox \
    --kiosk \
    --no-first-run \
    --no-default-browser-check \
    --disable-gpu \
    --disable-software-rasterizer \
    --window-position=0,0 \
    --window-size=1024,768 \
    --display=:0 \
    "${TARGET_URL}"
