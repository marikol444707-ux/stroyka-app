#!/bin/bash
# Install the daily check that the newest database dump can be opened.
# Safe to run again. The check itself does not run during installation.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PREFIX="${STROYKA_INSTALL_PREFIX:-}"

if [[ -n "$PREFIX" ]]; then
  UNIT_DIR="$PREFIX/etc/systemd/system"
else
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "Запустите от root: sudo bash scripts/install-backup-verify.sh" >&2
    exit 1
  fi
  UNIT_DIR="/etc/systemd/system"
fi

SERVICE_NAME="stroyka-backup-verify.service"
TIMER_NAME="stroyka-backup-verify.timer"
SERVICE_SRC="$REPO_ROOT/deploy/systemd/$SERVICE_NAME"
TIMER_SRC="$REPO_ROOT/deploy/systemd/$TIMER_NAME"

uninstall_units() {
  systemctl disable --now "$TIMER_NAME" || true
  rm -f -- "$UNIT_DIR/$SERVICE_NAME" "$UNIT_DIR/$TIMER_NAME"
  systemctl daemon-reload
  echo "Проверка резервных копий выключена."
}

if [[ "${1:-}" == "--uninstall" || "${1:-}" == "uninstall" ]]; then
  uninstall_units
  exit 0
fi
if [[ -n "${1:-}" ]]; then
  echo "Неизвестный аргумент. Запуск без аргументов ставит таймер, --uninstall снимает его." >&2
  exit 2
fi
if [[ ! -f "$SERVICE_SRC" || ! -f "$TIMER_SRC" ]]; then
  echo "В репозитории нет файлов systemd для проверки копий." >&2
  exit 1
fi

install -d -m 0755 "$UNIT_DIR"
install -m 0644 "$SERVICE_SRC" "$UNIT_DIR/$SERVICE_NAME"
install -m 0644 "$TIMER_SRC" "$UNIT_DIR/$TIMER_NAME"
systemctl daemon-reload
systemctl enable --now "$TIMER_NAME"
echo "Готово. Таймер $TIMER_NAME включён. Проверка идёт ночью и не тормозит выкладку."
echo "Журнал: journalctl -u stroyka-backup-verify -n 50"
