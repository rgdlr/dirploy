import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deploy, rebuildIndex } from '../../src/deployment/deploy.js'
import {
	DIRPLOY_INDEX_MARKER,
	discoverDeployedPaths,
	discoverPathEntries,
	generateIndexHtml,
} from '../../src/deployment/index-page.js'
import { DirployError } from '../../src/errors.js'
import type { GitClient, GitStatus } from '../../src/git/git-client.js'

describe('index page generation', () => {
	let tempDir: string

	beforeEach(async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dirploy-index-test-'))
	})

	afterEach(async () => {
		await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
	})

	describe('discoverDeployedPaths', () => {
		it('discovers top-level sites and ignores hidden, empty, and .noindex directories', async () => {
			await fs.mkdir(path.join(tempDir, '.git', 'objects'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'my-app', 'assets'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'docs'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'private-app'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'empty-dir'), { recursive: true })

			await fs.writeFile(path.join(tempDir, 'my-app', 'index.html'), '<h1>App</h1>')
			await fs.writeFile(path.join(tempDir, 'my-app', 'assets', 'app.js'), '')
			await fs.writeFile(path.join(tempDir, 'docs', 'index.html'), '<h1>Docs</h1>')
			await fs.writeFile(path.join(tempDir, 'private-app', 'index.html'), '<h1>Private</h1>')
			await fs.writeFile(path.join(tempDir, 'private-app', '.noindex'), '')
			await fs.writeFile(path.join(tempDir, 'index.html'), '<h1>Old Root</h1>')
			await fs.writeFile(path.join(tempDir, '.nojekyll'), '')

			const paths = await discoverDeployedPaths(tempDir)
			expect(paths).toEqual(['docs', 'my-app'])
		})
	})

	describe('discoverPathEntries', () => {
		it('extracts favicons from index.html or falls back to root favicon files', async () => {
			await fs.mkdir(path.join(tempDir, 'app-rel', 'assets'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'app-root-href'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'app-default-ico'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'app-no-icon'), { recursive: true })

			await fs.writeFile(
				path.join(tempDir, 'app-rel', 'index.html'),
				'<head><link rel="icon" href="./assets/logo.svg"></head>',
			)
			await fs.writeFile(
				path.join(tempDir, 'app-root-href', 'index.html'),
				'<head><link href="/favicon.png" rel="shortcut icon"></head>',
			)
			await fs.writeFile(path.join(tempDir, 'app-root-href', 'favicon.png'), 'png')
			await fs.writeFile(path.join(tempDir, 'app-default-ico', 'index.html'), '<head></head>')
			await fs.writeFile(path.join(tempDir, 'app-default-ico', 'favicon.ico'), 'ico')
			await fs.writeFile(path.join(tempDir, 'app-no-icon', 'index.html'), '<head></head>')

			const entries = await discoverPathEntries(tempDir)
			expect(entries).toEqual([
				{ path: 'app-default-ico', favicon: './app-default-ico/favicon.ico' },
				{ path: 'app-no-icon' },
				{ path: 'app-rel', favicon: './app-rel/assets/logo.svg' },
				{ path: 'app-root-href', favicon: './app-root-href/favicon.png' },
			])
		})

		it('extracts title, description, and ogImage metadata with relative path resolution', async () => {
			await fs.mkdir(path.join(tempDir, 'docs'), { recursive: true })
			await fs.writeFile(
				path.join(tempDir, 'docs', 'index.html'),
				`<head>
					<title>Fallback Title</title>
					<meta property="og:title" content="Docs &amp; Guides">
					<meta name="description" content="Complete reference &mdash; fast &amp; minimal.">
					<meta property="og:image" content="./banner.jpg">
				</head>`,
			)

			const entries = await discoverPathEntries(tempDir)
			expect(entries).toEqual([
				{
					path: 'docs',
					title: 'Docs & Guides',
					description: 'Complete reference — fast & minimal.',
					ogImage: './docs/banner.jpg',
				},
			])
		})
	})

	describe('generateIndexHtml', () => {
		it('renders search bar with 16px font, favicons, no h1/language text, and escapes special characters', () => {
			const html = generateIndexHtml(
				[{ path: 'apps/demo', favicon: './apps/demo/icon.svg' }, 'my-<script>'],
				{ title: 'User <Site> & Docs' },
			)

			expect(html).toContain(DIRPLOY_INDEX_MARKER)
			expect(html).toContain('<title>User &lt;Site&gt; &amp; Docs</title>')
			expect(html).not.toContain('<h1>')
			expect(html).not.toContain('Available paths')
			expect(html).toContain('id="search"')
			expect(html).toContain('font-size: 16px;')
			expect(html).toContain('<img class="icon" src="./apps/demo/icon.svg"')
			expect(html).toContain('<a href="./apps/demo/">')
			expect(html).toContain('<span class="path">apps/demo</span>')
			expect(html).toContain('<a href="./my-%3Cscript%3E/">')
			expect(html).toContain('<span class="path">my-&lt;script&gt;</span>')
		})

		it('applies zenkit layout tokens, metadata, accessible controls, and sanitizes unsafe favicons', () => {
			const html = generateIndexHtml(
				[
					{ path: 'safe', favicon: 'data:image/png;base64,AAAA' },
					{ path: 'xss', favicon: 'javascript:alert(1)' },
					{ path: 'bad-data', favicon: 'data:text/html,<script>alert(1)</script>' },
				],
				{ title: 'example.com' },
			)

			expect(html).toContain('<html lang="en">')
			expect(html).toContain('name="theme-color"')
			expect(html).toContain('--container-sm: 720px;')
			expect(html).toContain('min-height: 100dvh;')
			expect(html).toContain('@media (prefers-reduced-motion: reduce)')
			expect(html).toContain('id="search-clear"')
			expect(html).toContain('id="search-count"')
			expect(html).toContain('id="empty-state"')
			expect(html).toContain('width="20" height="20"')
			expect(html).toContain('src="data:image/png;base64,AAAA"')
			expect(html).not.toContain('javascript:alert(1)')
			expect(html).not.toContain('data:text/html')
		})

		it('renders expandable metadata panel with ogImage, title, and description in order', () => {
			const html = generateIndexHtml([
				{
					path: 'dirploy',
					title: 'Dirploy — Publish static builds',
					description: 'Isolated GitHub Pages deployments.',
					ogImage: './dirploy/banner.jpg',
				},
				{
					path: 'plain-app',
				},
				{
					path: 'unsafe-img',
					title: 'Safe Title',
					ogImage: 'javascript:alert(1)',
				},
			])

			expect(html).toContain('class="meta-toggle"')
			expect(html).toContain('aria-controls="meta-0"')
			expect(html).toContain('id="meta-0" class="meta-panel" hidden')
			const imageIdx = html.indexOf('data-src="./dirploy/banner.jpg"')
			const titleIdx = html.indexOf('<p class="meta-title">Dirploy — Publish static builds</p>')
			const descIdx = html.indexOf('<p class="meta-desc">Isolated GitHub Pages deployments.</p>')
			expect(imageIdx).toBeGreaterThan(-1)
			expect(titleIdx).toBeGreaterThan(imageIdx)
			expect(descIdx).toBeGreaterThan(titleIdx)

			expect(html).toContain(
				'data-search="dirploy dirploy — publish static builds isolated github pages deployments."',
			)
			expect(html).not.toContain('aria-controls="meta-1"')
			expect(html).not.toContain('javascript:alert(1)')
		})

		it('is deterministic across repeated calls', () => {
			const first = generateIndexHtml(['a', 'b'], { title: 'example.com' })
			const second = generateIndexHtml(['a', 'b'], { title: 'example.com' })
			expect(first).toBe(second)
		})
	})

	describe('deploy integration', () => {
		it('generates root index.html by default listing all available paths with favicons', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(
				path.join(sourceDir, 'index.html'),
				'<head><link rel="icon" href="icon.png"></head><h1>New App</h1>',
			)
			await fs.writeFile(path.join(sourceDir, 'icon.png'), 'png')

			let clonedRoot = ''
			let generatedRootIndex = ''

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.mkdir(path.join(dest, 'existing-project'), { recursive: true })
					await fs.writeFile(path.join(dest, 'existing-project', 'index.html'), '<h1>Existing</h1>')
					await fs.writeFile(path.join(dest, 'CNAME'), 'docs.example.com\n')
				},
				async add() {
					generatedRootIndex = await fs.readFile(path.join(clonedRoot, 'index.html'), 'utf-8')
				},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 2, updatedFiles: 0, removedFiles: 0 }
				},
			}

			await deploy({
				sourceDirectory: sourceDir,
				repository: 'testuser/testuser.github.io',
				destinationPath: 'new-app',
				gitClient: mockGit,
			})

			expect(generatedRootIndex).toContain('<title>docs.example.com</title>')
			expect(generatedRootIndex).toContain('href="./existing-project/"')
			expect(generatedRootIndex).toContain('href="./new-app/"')
			expect(generatedRootIndex).toContain('src="./new-app/icon.png"')
		})

		it('writes .noindex and excludes path from dirploy-managed index when index is false', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>Hidden App</h1>')

			let clonedRoot = ''
			let hasNoindex = false
			let rootIndexContent = ''

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.mkdir(path.join(dest, 'public-app'), { recursive: true })
					await fs.writeFile(path.join(dest, 'public-app', 'index.html'), '<h1>Public</h1>')
					await fs.writeFile(
						path.join(dest, 'index.html'),
						`<!DOCTYPE html>\n${DIRPLOY_INDEX_MARKER}\n<html></html>`,
					)
				},
				async add() {
					hasNoindex = await fs
						.stat(path.join(clonedRoot, 'hidden-app', '.noindex'))
						.then(() => true)
						.catch(() => false)
					rootIndexContent = await fs.readFile(path.join(clonedRoot, 'index.html'), 'utf-8')
				},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 2, updatedFiles: 1, removedFiles: 0 }
				},
			}

			await deploy({
				sourceDirectory: sourceDir,
				repository: 'testuser/testuser.github.io',
				destinationPath: 'hidden-app',
				index: false,
				gitClient: mockGit,
			})

			expect(hasNoindex).toBe(true)
			expect(rootIndexContent).toContain('href="./public-app/"')
			expect(rootIndexContent).not.toContain('href="./hidden-app/"')
		})

		it('warns and preserves custom root index.html when force is not set', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>New App</h1>')

			let clonedRoot = ''
			let rootIndexContent = ''
			const warnings: string[] = []

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.writeFile(path.join(dest, 'index.html'), '<h1>Custom Root</h1>')
				},
				async add() {
					rootIndexContent = await fs.readFile(path.join(clonedRoot, 'index.html'), 'utf-8')
				},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 1, updatedFiles: 0, removedFiles: 0 }
				},
			}

			await deploy({
				sourceDirectory: sourceDir,
				repository: 'testuser/testuser.github.io',
				destinationPath: 'new-app',
				gitClient: mockGit,
				onWarning: (w) => warnings.push(w),
			})

			expect(rootIndexContent).toBe('<h1>Custom Root</h1>')
			expect(warnings.some((w) => w.includes('custom index.html'))).toBe(true)
		})

		it('overwrites custom root index.html with warning when force is true', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>New App</h1>')

			let clonedRoot = ''
			let generatedRootIndex = ''
			const warnings: string[] = []

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.writeFile(path.join(dest, 'index.html'), '<h1>Custom Root</h1>')
				},
				async add() {
					generatedRootIndex = await fs.readFile(path.join(clonedRoot, 'index.html'), 'utf-8')
				},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 1, updatedFiles: 1, removedFiles: 0 }
				},
			}

			await deploy({
				sourceDirectory: sourceDir,
				repository: 'testuser/testuser.github.io',
				destinationPath: 'new-app',
				force: true,
				gitClient: mockGit,
				onWarning: (w) => warnings.push(w),
			})

			expect(warnings).toContain('Overwriting existing custom root index.html.')
			expect(generatedRootIndex).toContain(DIRPLOY_INDEX_MARKER)
			expect(generatedRootIndex).toContain('href="./new-app/"')
		})
	})

	describe('rebuildIndex', () => {
		it('regenerates root index.html without a source directory', async () => {
			let clonedRoot = ''
			let generatedRootIndex = ''

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.mkdir(path.join(dest, 'site-a'), { recursive: true })
					await fs.writeFile(path.join(dest, 'site-a', 'index.html'), '<h1>A</h1>')
				},
				async add() {
					generatedRootIndex = await fs.readFile(path.join(clonedRoot, 'index.html'), 'utf-8')
				},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 1, updatedFiles: 0, removedFiles: 0 }
				},
			}

			const result = await rebuildIndex({
				repository: 'testuser/testuser.github.io',
				gitClient: mockGit,
			})

			expect(result.changed).toBe(true)
			expect(result.url).toBe('https://testuser.github.io/')
			expect(generatedRootIndex).toContain('href="./site-a/"')
		})

		it('throws DirployError when custom root index.html exists without force', async () => {
			const mockGit: GitClient = {
				async clone(_repo, dest) {
					await fs.writeFile(path.join(dest, 'index.html'), '<h1>Custom</h1>')
				},
				async add() {},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: false, addedFiles: 0, updatedFiles: 0, removedFiles: 0 }
				},
			}

			await expect(
				rebuildIndex({
					repository: 'testuser/testuser.github.io',
					gitClient: mockGit,
				}),
			).rejects.toThrow(DirployError)
		})
	})
})
