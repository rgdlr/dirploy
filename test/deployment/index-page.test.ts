import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deploy } from '../../src/deployment/deploy.js'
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
		it('discovers top-level sites and ignores their internal subdirectories', async () => {
			await fs.mkdir(path.join(tempDir, '.git', 'objects'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'my-app', 'assets'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'my-app', 'about'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'docs'), { recursive: true })

			await fs.writeFile(path.join(tempDir, 'my-app', 'index.html'), '<h1>App</h1>')
			await fs.writeFile(path.join(tempDir, 'my-app', 'assets', 'app.js'), '')
			await fs.writeFile(path.join(tempDir, 'my-app', 'about', 'index.html'), '<h1>About</h1>')
			await fs.writeFile(path.join(tempDir, 'docs', 'index.html'), '<h1>Docs</h1>')
			await fs.writeFile(path.join(tempDir, 'index.html'), '<h1>Old Root</h1>')
			await fs.writeFile(path.join(tempDir, '.nojekyll'), '')

			const paths = await discoverDeployedPaths(tempDir)
			expect(paths).toEqual(['docs', 'my-app'])
		})

		it('discovers only level-1 directories with files and ignores nested paths, hidden, and empty directories', async () => {
			await fs.mkdir(path.join(tempDir, 'apps', 'frontend'), { recursive: true })
			await fs.mkdir(path.join(tempDir, 'empty-dir'), { recursive: true })
			await fs.writeFile(path.join(tempDir, 'apps', 'frontend', 'index.html'), '<h1>FE</h1>')

			const paths = await discoverDeployedPaths(tempDir)
			expect(paths).toEqual(['apps'])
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
	})

	describe('generateIndexHtml', () => {
		it('renders search bar with 16px font, favicons, no h1/language text, and escapes special characters', () => {
			const html = generateIndexHtml(
				[{ path: 'apps/demo', favicon: './apps/demo/icon.svg' }, 'my-<script>'],
				{ title: 'User <Site> & Docs' },
			)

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

		it('is deterministic across repeated calls', () => {
			const first = generateIndexHtml(['a', 'b'], { title: 'example.com' })
			const second = generateIndexHtml(['a', 'b'], { title: 'example.com' })
			expect(first).toBe(second)
		})
	})

	describe('deploy integration', () => {
		it('generates root index.html listing all available paths with favicons when index option is true', async () => {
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
				index: true,
				gitClient: mockGit,
			})

			expect(generatedRootIndex).toContain('<title>docs.example.com</title>')
			expect(generatedRootIndex).toContain('href="./existing-project/"')
			expect(generatedRootIndex).toContain('href="./new-app/"')
			expect(generatedRootIndex).toContain('src="./new-app/icon.png"')
		})

		it('does not create or modify root index.html when index option is omitted or false', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>New App</h1>')

			let clonedRoot = ''
			let rootIndexContent = ''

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
			})

			expect(rootIndexContent).toBe('<h1>Custom Root</h1>')
		})

		it('throws DirployError when a custom root index.html exists and force is not set', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>New App</h1>')

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					await fs.writeFile(path.join(dest, 'index.html'), '<h1>Custom Root</h1>')
				},
				async add() {},
				async commit() {},
				async push() {},
				async status(): Promise<GitStatus> {
					return { changed: true, addedFiles: 1, updatedFiles: 0, removedFiles: 0 }
				},
			}

			await expect(
				deploy({
					sourceDirectory: sourceDir,
					repository: 'testuser/testuser.github.io',
					destinationPath: 'new-app',
					index: true,
					gitClient: mockGit,
				}),
			).rejects.toThrow(DirployError)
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
				index: true,
				force: true,
				gitClient: mockGit,
				onWarning: (w) => warnings.push(w),
			})

			expect(warnings).toContain('Overwriting existing custom root index.html.')
			expect(generatedRootIndex).toContain(DIRPLOY_INDEX_MARKER)
			expect(generatedRootIndex).toContain('href="./new-app/"')
		})

		it('updates an existing dirploy-generated root index.html without requiring force', async () => {
			const sourceDir = path.join(tempDir, 'dist')
			await fs.mkdir(sourceDir, { recursive: true })
			await fs.writeFile(path.join(sourceDir, 'index.html'), '<h1>New App</h1>')

			let clonedRoot = ''
			let generatedRootIndex = ''

			const mockGit: GitClient = {
				async clone(_repo, dest) {
					clonedRoot = dest
					await fs.writeFile(
						path.join(dest, 'index.html'),
						`<!DOCTYPE html>\n${DIRPLOY_INDEX_MARKER}\n<html></html>`,
					)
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
				index: true,
				gitClient: mockGit,
			})

			expect(generatedRootIndex).toContain(DIRPLOY_INDEX_MARKER)
			expect(generatedRootIndex).toContain('href="./new-app/"')
		})
	})
})
