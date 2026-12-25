# Contributing

This project is published so that others can use it. It is maintained for the maintainers' own needs,
and there is no promise of support or of a response time.

Reports of a wrong or missing price, and occasional pull requests, are welcome. Each one is reviewed
case by case, and may be declined if it does not fit.

## Setup

You need the Node.js version in [`.nvmrc`](.nvmrc) (the current LTS, Node 26) and npm, which comes with it.

```sh
git clone https://github.com/openadviser/ai-catalog.git
cd ai-catalog
npm ci
npm run check    # everything except PHP
npm run verify   # the full local gate; needs PHP and Composer, see below
```

| Command                  | What it does                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `npm run verify`         | The full local gate: `check`, `clients:check` and the PHP client's `composer check` |
| `npm run check`          | Typecheck, lint, tests, links, coverage table, conformance and data. No PHP needed  |
| `npm run clients:check`  | Compares both clients on `data/` and rehearses an update offline. Needs PHP         |
| `npm run typecheck`      | TypeScript in strict mode, no output                                                |
| `npm run lint`           | Biome lint and format check                                                         |
| `npm run format`         | Biome: fix formatting and import order                                              |
| `npm test`               | Vitest                                                                              |
| `npm run links`          | Checks relative links and anchors in the Markdown files, offline                    |
| `npm run coverage:table` | Regenerates the coverage table in the README from `data/`                           |

`npm run verify` stops at once if Node, PHP or Composer is missing or too old, or if a local override
of the PHP tools' settings exists. It resolves the newest PHP dependencies into `clients/php/vendor/`.
`npm run clients:check` alone installs that directory without the development tools, as CI does; run
`composer install` there to get them back.

On every pull request CI runs `check` and `clients:check`. It runs the PHP client's `composer check`
only when files that can affect the client change (the paths in
[`php.yml`](.github/workflows/php.yml)), on PHP 8.3 with the lowest dependencies and on 8.4 and 8.5
with the highest.

## PHP client

The PHP client lives in [`clients/php/`](clients/php/) and has its own toolchain. You need PHP 8.3
or newer and Composer 2.

```sh
cd clients/php
composer install
composer check
```

`composer check` runs the checks CI runs on each PHP version: PHPUnit, PHPStan at level max with the
strict rules, and PHP-CS-Fixer (`@PER-CS` plus the risky rules its config opts into).
`composer cs-fix` fixes the style. `composer test`, `composer phpstan` and `composer cs-check` run
each one alone.

`composer.lock` is not committed. This package is a library: every consumer resolves its own
dependency set, and CI checks the lowest and the highest sets instead of pinning one here.

## Report a wrong or missing price

Open a _Wrong or missing price_ issue. The form asks for what we need to check it:

- the **URL of the provider's page** that shows the price, and
- the **date you read it** on that page.

Without both we cannot tell whether the catalog is wrong or the page changed since. Say which model,
tier and component you mean, what the page shows, and what the catalog shows. A screenshot helps.

If you think a price was changed or presented in a misleading way on purpose, do not open a public issue.
Follow [SECURITY.md](SECURITY.md).

## Add a source or a provider

A pull request that adds one is welcome, and may be declined if it does not fit. The steps are in
[docs/adding-a-source.md](docs/adding-a-source.md). In short, the official page is the source of truth,
every price must carry its provenance, and a reader must fail closed.

## Pull requests

- Keep a pull request to one change.
- Run `npm run verify` before you push, or `npm run check` if you have no PHP, and
  say so in the pull request.
- Fill in the pull request template: sources linked, fixtures updated, conformance vectors pass, and a
  [CHANGELOG](CHANGELOG.md) entry.
- A data change must link the provider page it comes from and say when you read it.

## Commit messages

- A plain imperative subject, at most 72 characters: `Add the OpenAI batch tier`.
- No type prefix (`feat:`, `fix:` and so on) and no trailing full stop.
- Use the body, wrapped at about 72 characters, to say why when the subject is not enough.
