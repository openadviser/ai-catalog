#!/usr/bin/env bash
# The local gate: `npm run verify`. It checks the tools first, then runs what the pull request
# checks run (.github/workflows/ci.yml and php.yml), on one PHP version with the newest
# dependencies. CI adds the other PHP versions and the lowest dependency set.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

fail() {
  echo "verify: $1" >&2
  exit 1
}

want="$(tr -d '[:space:]' < .nvmrc)"
command -v node >/dev/null || fail "Node.js is missing. Install Node ${want} (.nvmrc)."
have="$(node -p 'process.versions.node')"
[ "${have%%.*}" = "${want%%.*}" ] || fail "Node ${want} is required (.nvmrc), found ${have}."
[ -d node_modules ] || fail "node_modules is missing. Run npm ci first."
command -v php >/dev/null || fail "PHP is missing. Install PHP 8.3 or newer."
php -r 'exit(PHP_VERSION_ID >= 80300 ? 0 : 1);' \
  || fail "PHP 8.3 or newer is required, found $(php -r 'echo PHP_VERSION;')."
command -v composer >/dev/null || fail "Composer is missing. Install Composer 2."
case "$(composer --version --no-ansi 2>/dev/null)" in
  *"Composer version 2."*) ;;
  *) fail "Composer 2 is required." ;;
esac
# The PHP tools prefer these ignored files to the committed settings, so a pass would prove less.
for override in phpunit.xml phpstan.neon .php-cs-fixer.php; do
  [ ! -e "clients/php/${override}" ] \
    || fail "clients/php/${override} overrides the committed settings. Move it away first."
done

# Vitest then refuses a leftover `.only` and never writes a missing snapshot, as in CI.
export CI=true
# Settings a shell may carry that make Composer read another manifest, skip scripts or pick other
# packages.
unset COMPOSER COMPOSER_SKIP_SCRIPTS COMPOSER_NO_DEV COMPOSER_PREFER_LOWEST

npm run check
# The lock file is ignored by Git and refreshed below, so an old one says nothing about composer.json.
composer --working-dir=clients/php validate --strict --no-check-lock
status=0
npm run clients:check || status=$?
# The step above removed the development tools. Put them back even when it failed.
composer --working-dir=clients/php update --prefer-stable --no-interaction --no-progress
[ "${status}" -eq 0 ] || fail "npm run clients:check failed."
composer --working-dir=clients/php check
echo "verify: every check passed."
