#!/usr/bin/env bash
# Disposable WP-CLI container only; normal authentication and check selection.
set -euo pipefail
cd /var/www/html
out=wp-content/plugins/plugin-check/tests/e2e/qa-output
# Each invocation is captured separately so wp-env's own output cannot affect JSON.
capture() {
    local name=$1
    shift
    local code=0
    wp --allow-root plugin check "$@" >"$out/$name.json" 2>"$out/$name.txt" || code=$?
    printf '%s\n' "$code" >"$out/$name-exit.txt"
}
capture static pcp-e2e-fixture --categories=security --format=json
capture mixed pcp-e2e-fixture --categories=security,performance --format=json
capture inactive inactive-fixture --categories=security,performance --format=json
capture early pcp-e2e-fixture --categories=security,performance --format=json --require=./wp-content/plugins/plugin-check/cli.php
# Exit codes of scans with findings are not required to be 0; compare like selections.
test "$(cat "$out/static-exit.txt")" = "$(cat "$out/mixed-exit.txt")"
test "$(grep -c 'Runtime checks cannot run' "$out/mixed.txt")" -eq 1
test "$(grep -c 'Runtime checks cannot run' "$out/inactive.txt")" -eq 1
! grep -q 'Runtime checks cannot run' "$out/static.txt"
grep -q -- '--require=' "$out/mixed.txt"
grep -q 'inactive' "$out/inactive.txt"
# Evidence should be valid JSON for fixture scans with deliberate findings.
php -r 'foreach (array_slice($argv,1) as $f) { $v=json_decode(file_get_contents($f),true); if (!is_array($v) || json_last_error()!==JSON_ERROR_NONE) { fwrite(STDERR,"Invalid JSON: $f\n"); exit(1); } }' "$out/static.json" "$out/mixed.json" "$out/inactive.json" "$out/early.json"
# Early runtime eligibility must be verified from stdout/stderr and exit, not assumed.
if grep -q 'Runtime checks cannot run' "$out/early.txt"; then
    echo "Early CLI still reported runtime unavailable; inspect environment." >&2
    exit 1
fi
