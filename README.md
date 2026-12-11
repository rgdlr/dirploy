# Dirploy

Publish static build artifacts from any private or public GitHub repository into an isolated directory of your `github.io` user site.

![Dirploy banner](./site/public/banner.jpg)

```text
my-project (private or public) -> username.github.io/my-project -> https://username.github.io/my-project/
```

## Install

Requires Node.js `>=20.0.0`.

```bash
npm install --save-dev dirploy
```

## Quick Start

```bash
npx dirploy ./dist
npx dirploy ./dist --path my-project
npx dirploy init
```

## CLI

| Command            | Description                                         |
| ------------------ | --------------------------------------------------- |
| `dirploy [source]` | Publish static build artifacts (default: `./dist`)  |
| `dirploy init`     | Create `dirploy.config.json` with inferred defaults |
| `dirploy index`    | Regenerate root `index.html` listing deployed paths |

<details>
<summary>All CLI options</summary>

```text
Arguments:
  source                     Static directory to publish (default: ./dist)

Options:
  -v, -V, --version          output the version number
  --path <path>              Destination directory inside the User Site repository
  --repo <owner/repository>  Destination repository (default: <owner>/<owner>.github.io)
  --branch <branch>          Destination branch (default: main)
  --message <message>        Git commit message (default: Deploy <path>)
  --local-repo <path>        Path to local clone of User Site repository
  --domain, --cname <domain> Custom domain for public site URL
  --exclude <patterns>       Comma-separated patterns to exclude from deployment
  --no-clean                 Do not remove existing files in destination directory
  --no-jekyll                Create .nojekyll at repository root if missing
  --no-index                 Exclude this path from the generated root index.html
  --ssh                      Use SSH protocol (git@github.com) for Git operations
  --no-ssh                   Use HTTPS protocol instead of SSH
  --dry-run                  Calculate and display deployment without modifying destination
  --force                    Allow potentially destructive operations explicitly
  -h, --help                 Display help
```

</details>

## Configuration

Define optional defaults in `dirploy.config.json` (or generate one with `npx dirploy init`). Precedence: `CLI arguments -> dirploy.config.json -> Defaults`.

```json
{
	"$schema": "https://raw.githubusercontent.com/rgdlr/dirploy/main/schema.json",
	"source": "dist",
	"path": "my-project",
	"branch": "main",
	"clean": true,
	"nojekyll": true
}
```

## Documentation

- [Authentication, CI, Bundlers, Safety & API Guide](./docs/guide.md)
- [Project Website](https://rgdlr.github.io/dirploy/)

## License

MIT
