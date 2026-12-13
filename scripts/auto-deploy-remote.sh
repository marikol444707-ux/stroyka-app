#!/bin/bash
# Runs on the server. Checks out one exact commit and runs the existing deploy.sh.
# deploy.sh itself does `git pull --ff-only`, which can move past the approved
# commit. A temporary git wrapper keeps that pull from changing HEAD.
set -euo pipefail

apply_only=0
if [[ "${1:-}" == "--apply-only" ]]; then
  apply_only=1
  shift
fi

target_sha="${1:-}"
app_root="${STROYKA_APP_ROOT:-/var/www/stroyka-app}"
deploy_script="${STROYKA_DEPLOY_SCRIPT:-$app_root/deploy.sh}"

if [[ ! "$target_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "ОШИБКА: нужен полный SHA коммита из 40 шестнадцатеричных символов." >&2
  exit 2
fi
if [[ ! -d "$app_root" ]]; then
  echo "ОШИБКА: нет каталога приложения." >&2
  exit 2
fi
if [[ ! -f "$deploy_script" ]]; then
  echo "ОШИБКА: не найден deploy.sh." >&2
  exit 2
fi

cd "$app_root"
rollback_sha="$(git rev-parse HEAD)"
if [[ ! "$rollback_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "ОШИБКА: текущий коммит сервера не похож на SHA." >&2
  exit 2
fi

echo "Целевой коммит: $target_sha"

# Hold the same lock as deploy.sh before changing the checkout. A manual
# deploy must not be reading these files while HEAD is reset. deploy.sh locks
# the file again on its own descriptor; the temporary flock wrapper below lets
# that second lock succeed while this process keeps the real one.
lock_file="${DEPLOY_LOCK_FILE:-/var/lock/stroyka-deploy.lock}"
lock_wait="${STROYKA_LOCK_WAIT:-1200}"
if [[ ! "$lock_wait" =~ ^[0-9]+$ ]]; then
  echo "ОШИБКА: некорректное время ожидания блокировки." >&2
  exit 1
fi
if ! command -v flock >/dev/null; then
  echo "ОШИБКА: на сервере нет команды flock." >&2
  exit 1
fi
export STROYKA_REAL_FLOCK
export STROYKA_DEPLOY_LOCK_FILE
STROYKA_REAL_FLOCK="$(command -v flock)"
STROYKA_DEPLOY_LOCK_FILE="$lock_file"
# pull-deploy.sh already holds this lock. Taking it again would wait on ourselves.
if [[ "${STROYKA_EXTERNAL_LOCK:-}" == "1" ]]; then
  if [[ ! -e "$lock_file" ]]; then
    echo "ОШИБКА: внешняя блокировка не подготовлена." >&2
    exit 1
  fi
else
  if ! exec 8>"$lock_file"; then
    echo "ОШИБКА: не удалось открыть блокировку выкладки." >&2
    exit 1
  fi
  if ! "$STROYKA_REAL_FLOCK" -w "$lock_wait" 8; then
    rollback_sha="$(git rev-parse HEAD)"
    printf 'STROYKA_ROLLBACK_SHA=%s\n' "$rollback_sha"
    echo "Другой деплой уже выполняется. Сервер не менялся." >&2
    exit 1
  fi
fi

# Re-read after the lock: a manual deploy may have moved HEAD while we waited.
# An older CI run must not replace that newer checkout. --apply-only is the
# rollback path and must still be allowed to move backward.
rollback_sha="$(git rev-parse HEAD)"
if [[ ! "$rollback_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "ОШИБКА: текущий коммит сервера не похож на SHA." >&2
  exit 2
fi
printf 'STROYKA_ROLLBACK_SHA=%s\n' "$rollback_sha"
echo "Точка отката: $rollback_sha"
if [[ "$apply_only" -eq 0 ]]; then
  if git fetch origin main \
    && git cat-file -e "${target_sha}^{commit}" \
    && git merge-base --is-ancestor "$target_sha" HEAD \
    && [[ "$(git rev-parse HEAD)" != "$target_sha" ]]; then
    echo "STROYKA_SKIP=newer"
    echo "На сервере уже более новый коммит. Этот коммит не выкладываю, чтобы не откатить сайт."
    exit 0
  fi
fi

switched=0

pin_and_deploy() {
  local sha="$1"
  local wrap real now status rollback_only="${2:-0}"
  echo "Скачиваю коммит $sha"
  # Failures here must return. Inside a function, set -e can abort the whole
  # shell before the rollback trap sees the error.
  if ! git fetch origin main; then
    echo "ОШИБКА: не удалось скачать ветку main." >&2
    return 1
  fi
  if ! git cat-file -e "${sha}^{commit}"; then
    if ! git fetch origin "$sha"; then
      echo "ОШИБКА: коммит $sha не скачался с origin." >&2
      return 1
    fi
  fi
  if ! git cat-file -e "${sha}^{commit}"; then
    echo "ОШИБКА: коммита $sha нет на сервере." >&2
    return 1
  fi
  local source_sha
  source_sha="$(git rev-parse HEAD)" || return 1
  if git symbolic-ref -q HEAD >/dev/null; then
    if ! git reset --hard "$sha"; then
      echo "ОШИБКА: не удалось переключить ветку на $sha." >&2
      return 1
    fi
  elif ! git checkout -B main "$sha"; then
    echo "ОШИБКА: не удалось переключить ветку на $sha." >&2
    return 1
  fi
  switched=1
  now="$(git rev-parse HEAD)" || return 1
  if [[ "$now" != "$sha" ]]; then
    echo "ОШИБКА: после переключения HEAD=$now, а нужен $sha." >&2
    return 1
  fi

  wrap="$(mktemp -d)" || return 1
  real="$(command -v git)" || return 1
  cat > "$wrap/git" << 'EOF'
#!/bin/bash
set -euo pipefail
if [[ "${1:-}" == "pull" ]]; then
  current="$("$STROYKA_REAL_GIT" rev-parse HEAD)"
  if [[ "$current" != "$STROYKA_PINNED_SHA" ]]; then
    echo "ОШИБКА: HEAD $current не равен закреплённому коммиту $STROYKA_PINNED_SHA. git pull остановлен." >&2
    exit 1
  fi
  echo "git pull пропущен: остаёмся на коммите $STROYKA_PINNED_SHA"
  exit 0
fi
exec "$STROYKA_REAL_GIT" "$@"
EOF
  chmod 700 "$wrap/git"
  cat > "$wrap/flock" << 'EOF'
#!/bin/bash
set -euo pipefail
if [[ "${1:-}" == "-n" && "${2:-}" =~ ^[0-9]+$ ]]; then
  target="$(readlink -f "/proc/self/fd/$2" 2>/dev/null || true)"
  expected="$(readlink -f "$STROYKA_DEPLOY_LOCK_FILE")"
  if [[ -n "$target" && "$target" == "$expected" ]]; then
    exit 0
  fi
fi
exec "$STROYKA_REAL_FLOCK" "$@"
EOF
  chmod 700 "$wrap/flock"

  # Old deploy.sh is read AFTER the checkout and cannot know about later
  # revisions. Scope this adapter to the two rollback paths and one exact argv.
  if [[ "$rollback_only" == 1 ]]; then
    export STROYKA_REAL_PYTHON
    STROYKA_REAL_PYTHON="$(command -v python3)" || return 1
    cat > "$wrap/python3" <<'PYTHON_WRAPPER'
#!/bin/bash
set -euo pipefail
if [[ "$#" -eq 4 && "$1" == "-m" && "$2" == alembic && "$3" == upgrade && "$4" == head ]]; then
  exec "$STROYKA_REAL_PYTHON" - <<'ROLLBACK_CHECK'
import os
import sys
from contextlib import closing
from alembic.config import Config
from alembic.script import ScriptDirectory
from backend.db import DB_CONFIG
import psycopg2

import io
from pathlib import Path
import subprocess
import tarfile
import tempfile

# Read the migration graph of the exact release being reverted, not a moving
# branch. Only a strict descendant on the same linear history may bypass upgrade.
def descendants(head):
    source = os.environ['STROYKA_ROLLBACK_SOURCE']
    git = os.environ['STROYKA_REAL_GIT']
    if subprocess.run([git, 'merge-base', '--is-ancestor', 'HEAD', source]).returncode:
        return set()
    archive = subprocess.check_output([git, 'archive', '--format=tar', source, 'migrations/versions'])
    with tempfile.TemporaryDirectory() as tmp, tarfile.open(fileobj=io.BytesIO(archive)) as files:
        versions = Path(tmp) / 'versions'
        versions.mkdir()
        for member in files:
            path = Path(member.name)
            if member.isfile() and path.parent == Path('migrations/versions') and path.suffix == '.py':
                (versions / path.name).write_bytes(files.extractfile(member).read())
        graph = ScriptDirectory(tmp)
        revision = graph.get_current_head()
        newer = set()
        while revision and revision != head:
            node = graph.get_revision(revision)
            if node.dependencies or not isinstance(node.down_revision, str) or revision in newer:
                return set()
            newer.add(revision)
            revision = node.down_revision
        return newer if revision and graph.get_revision(head) else set()


head = ScriptDirectory.from_config(Config('alembic.ini')).get_current_head()
chain = descendants(head)
if chain:
    with closing(psycopg2.connect(**DB_CONFIG)) as db, db.cursor() as cur:
        db.set_session(readonly=True)
        cur.execute("SELECT to_regclass('public.alembic_version')")
        if cur.fetchone()[0] is not None:
            cur.execute('SELECT version_num FROM public.alembic_version')
            versions = cur.fetchall()
            if len(versions) == 1 and versions[0][0] in chain:
                print('Откат приложения. Сохраняю совместимую версию базы', versions[0][0])
                sys.exit(0)
os.execv(sys.executable, [sys.executable, '-m', 'alembic', 'upgrade', 'head'])
ROLLBACK_CHECK
fi
exec "$STROYKA_REAL_PYTHON" "$@"
PYTHON_WRAPPER
    chmod 700 "$wrap/python3" || return 1
  fi

  set +e
  STROYKA_ROLLBACK_SOURCE="$source_sha" STROYKA_REAL_GIT="$real" STROYKA_PINNED_SHA="$sha" PATH="$wrap:$PATH" bash "$deploy_script"
  status=$?
  set -e
  rm -rf "$wrap"
  if [[ "$status" -ne 0 ]]; then
    echo "ОШИБКА: deploy.sh завершился с кодом $status для коммита $sha." >&2
    return "$status"
  fi
  now="$(git rev-parse HEAD)" || return 1
  if [[ "$now" != "$sha" ]]; then
    echo "ОШИБКА: deploy.sh сдвинул HEAD на $now, ожидался $sha." >&2
    return 1
  fi
  echo "deploy.sh завершён на коммите $sha"
  return 0
}

rollback() {
  trap - ERR
  if [[ "$switched" -eq 0 ]]; then
    echo "ОШИБКА до смены коммита. Сервер остался на $rollback_sha." >&2
    exit 1
  fi
  echo "ОШИБКА выкладки. Возвращаю сервер на $rollback_sha и снова запускаю deploy.sh." >&2
  if pin_and_deploy "$rollback_sha" 1; then
    echo "Откат выполнен: $rollback_sha." >&2
  else
    echo "ОШИБКА: откат на $rollback_sha не удался. Сервер нужно проверить вручную." >&2
  fi
  exit 1
}

if [[ "$apply_only" -eq 1 ]]; then
  pin_and_deploy "$target_sha" 1
  echo "Коммит $target_sha применён."
  exit 0
fi

trap rollback ERR
pin_and_deploy "$target_sha"
trap - ERR
echo "Сервер на коммите $target_sha"
