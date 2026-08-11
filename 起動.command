#!/bin/bash
# サイネージ形状プレビューをローカルで起動するスクリプト
# ダブルクリックで起動 → ブラウザが自動で開きます
# このターミナルウィンドウを閉じるとサーバーも止まります

cd "$(dirname "$0")"
PORT=8931

if ! curl -s -o /dev/null "http://127.0.0.1:$PORT"; then
  echo "サーバーを起動しています (port $PORT)..."
  python3 -m http.server "$PORT" --bind 127.0.0.1 &>/dev/null &
  SERVER_PID=$!
  sleep 1
else
  echo "サーバーは既に起動しています (port $PORT)"
fi

open "http://localhost:$PORT"
echo ""
echo "ブラウザで http://localhost:$PORT が開きます。"
echo "終了するにはこのウィンドウを閉じてください。"

if [ -n "$SERVER_PID" ]; then
  wait "$SERVER_PID"
fi
