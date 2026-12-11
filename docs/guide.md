# Dirploy Guide

Extended configuration, CI authentication, bundler setup, programmatic API, and troubleshooting reference.

## Authentication

### Local Development

Dirploy uses your existing authenticated Git environment and never prompts for raw passwords:

- **SSH keys**: Works automatically when your machine can push via `git@github.com:...` (`--ssh`).
- **HTTPS**: Uses standard Git credential helpers or environment tokens (`--no-ssh`).
- **GitHub CLI (`gh`)**: Supported optionally as a fallback for owner resolution, not required.

### Continuous Integration (GitHub Actions)

- **Same repository**: Use the default `GITHUB_TOKEN`:

  ```yaml
  - run: npx dirploy ./dist
    env:
      GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  ```

- **Different repository** (for example, publishing from `my-app` into `username.github.io`): Provide a Personal Access Token with `Contents: Read and write` on the target repository via `DIRPLOY_TOKEN`:

  ```yaml
  - run: npx dirploy ./dist
    env:
      DIRPLOY_TOKEN: ${{ secrets.DIRPLOY_TOKEN }}
  ```

Complete workflow example:

```yaml
name: Deploy

on:
  push:
    branches:
      - main

permissions:
  contents: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - run: npx dirploy ./dist
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

## Bundler Base URL Guide

Because Dirploy publishes to an isolated subpath (`https://<owner>.github.io/<subpath>/`), root-relative URLs like `<script src="/assets/app.js">` will 404. Dirploy inspects `index.html` and warns when absolute root paths are detected.

- **Vite** (`vite.config.ts`):

  ```ts
  export default defineConfig({
    base: './',
  })
  ```

- **Astro** (`astro.config.mjs`):

  ```js
  export default defineConfig({
    base: '/<subpath>/',
  })
  ```

- **Next.js Static Export** (`next.config.js`):

  ```js
  module.exports = {
    output: 'export',
    basePath: '/<subpath>',
  }
  ```

- **Webpack**: Set `publicPath: './'` or `publicPath: '/<subpath>/'`.

## Safety Model

- **Subdirectory isolation**: Only modifies the assigned destination directory; sibling projects and root files stay untouched.
- **No root overwrites**: Deployments to `.` are rejected.
- **Path traversal protection**: Relative escapes (`../`) and absolute paths are rejected.
- **No force push**: Never executes force pushes or history rewrites.
- **Dry-run mode**: Preview changes safely with `--dry-run`.
- **Credential protection**: Tokens and secrets are never printed in logs or error messages.

## Programmatic API

```typescript
import { deploy } from 'dirploy'

const result = await deploy({
	sourceDirectory: './dist',
	repository: 'username/username.github.io',
	branch: 'main',
	destinationPath: 'my-project',
	commitMessage: 'Deploy my-project',
	dryRun: false,
})

console.log(result.url)
```

`rebuildIndex` is also exported from `dirploy` to regenerate the root `index.html` listing deployed paths.

## Limitations & Troubleshooting

- **Target repository does not exist**: Create your GitHub Pages User Site (`username.github.io`) on GitHub before your first deployment.
- **Authentication failed**: Verify `gh auth status`, your Git SSH credentials, or `DIRPLOY_TOKEN` permissions.
- **Remote branch changed**: Another deployment completed while yours was in progress; retry the deployment.
