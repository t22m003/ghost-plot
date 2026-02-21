#!/bin/bash

# プロジェクトルートへ移動
cd "$(dirname "$0")"

echo "======================================"
echo " Starting prop1 Setup and Execution "
echo "======================================"

echo "Installing node dependencies across all workspaces..."
npm install

echo "Starting frontend and backend concurrently..."
npm run dev --workspace=packages/backend &
BACKEND_PID=$!

npm run dev --workspace=packages/frontend &
FRONTEND_PID=$!

# Wait for both processes
wait $BACKEND_PID $FRONTEND_PID
