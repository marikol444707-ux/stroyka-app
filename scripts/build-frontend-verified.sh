#!/bin/bash
# Build and verify an unpublished frontend artifact from explicit backend settings.
# No service control, publication, database access or environment-file modification.
set -euo pipefail

if [ "$#" -ne 3 ] || [ -z "$3" ]; then
  echo 'Usage: bash scripts/build-frontend-verified.sh SERVICE_ENVIRONMENT BACKEND_ENV_PATH OUTPUT_DIR' >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
service_environment="$1"
backend_env_path="$2"
output_dir="$3"
if [ -n "$backend_env_path" ] && [ ! -f "$backend_env_path" ]; then
  echo 'Backend environment file is missing' >&2
  exit 2
fi
# Do not overwrite an existing artifact (including a published build).
if [ -e "$output_dir" ] && { [ ! -d "$output_dir" ] || [ -n "$(ls -A -- "$output_dir")" ]; }; then
  echo 'Output directory must be new or empty' >&2
  exit 2
fi
settings="$(bash "$root/scripts/resolve-frontend-build-env.sh" "$service_environment" "$backend_env_path")"
build_environment=()
while IFS= read -r setting; do
  if [ -n "$setting" ]; then build_environment+=("$setting"); fi
done <<< "$settings"
if ! grep -Eq '^REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED=(true|false)$' <<< "$settings"; then
  echo 'Missing resolved supplier contract bindings mode' >&2
  exit 2
fi
mkdir -p -- "$output_dir"
output_dir="$(cd "$output_dir" && pwd)"
cd "$root"
env "${build_environment[@]}" BUILD_PATH="$output_dir" npm run build
printf '%s\n' "$settings" | python3 scripts/verify-frontend-feature-build.py "$output_dir"
