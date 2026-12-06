import { existsSync, promises as fs, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DirployError } from '../errors.js'
import {
	assertSafeDestinationInsideRepository,
	detectSubpathAssetWarnings,
	normalizeDestinationPath,
	validateSourceDirectory,
} from '../filesystem/paths.js'
import { createTemporaryRepository, DefaultGitClient, type GitClient } from '../git/git-client.js'
import {
	buildSiteUrl,
	findLocalUserSiteRepository,
	getGitRemoteUrl,
	parseGitHubUrl,
} from '../github/resolver.js'
import { discoverPathEntries, generateIndexHtml, isDirployGeneratedIndex } from './index-page.js'
import { type DirectorySynchronizer, SafeDirectorySynchronizer } from './synchronizer.js'

export interface DeploymentOptions {
	sourceDirectory: string
	repository: string
	branch?: string
	destinationPath: string
	commitMessage?: string
	dryRun?: boolean
	localRepo?: string
	domain?: string
	cname?: string
	clean?: boolean
	exclude?: string[]
	nojekyll?: boolean
	index?: boolean
	force?: boolean
	ssh?: boolean
	maxRetries?: number
	gitClient?: GitClient
	synchronizer?: DirectorySynchronizer
	onProgress?: (step: 'synchronizing' | 'committing' | 'pushing' | 'retrying') => void
	onWarning?: (warning: string) => void
}

export interface RebuildIndexOptions {
	repository: string
	branch?: string
	commitMessage?: string
	dryRun?: boolean
	localRepo?: string
	domain?: string
	cname?: string
	ssh?: boolean
	force?: boolean
	maxRetries?: number
	gitClient?: GitClient
	onProgress?: (step: 'committing' | 'pushing' | 'retrying') => void
	onWarning?: (warning: string) => void
}

export interface RebuildIndexResult {
	changed: boolean
	addedFiles: number
	updatedFiles: number
	removedFiles: number
	repository: string
	branch: string
	url: string
}

export interface DeploymentResult {
	changed: boolean
	addedFiles: number
	updatedFiles: number
	removedFiles: number
	repository: string
	branch: string
	destinationPath: string
	url: string
	isFirstDeployment?: boolean
	warnings?: string[]
}

export interface DeploymentPlan {
	sourceDirectory: string
	destinationPath: string
	repository: string
	branch: string
	commitMessage: string
	dryRun: boolean
	siteUrl: string
	cloneUrl: string
	owner: string
	referenceRepo?: string | null
	customDomain?: string
	clean: boolean
	exclude: string[]
	nojekyll: boolean
	index: boolean
	force: boolean
}

function hasLocalSshConfig(): boolean {
	if (process.env.SSH_AUTH_SOCK) {
		return true
	}
	try {
		const sshDir = path.join(os.homedir(), '.ssh')
		if (!existsSync(sshDir)) {
			return false
		}
		const entries = readdirSync(sshDir)
		return entries.some((file) => file.startsWith('id_') || file === 'config')
	} catch {
		return false
	}
}

export function resolveCloneUrl(
	repository: string,
	currentRemoteUrl?: string | null,
	options?: { ssh?: boolean },
): string {
	const trimmed = repository.trim()

	const isLocalOrFileProtocol =
		trimmed.startsWith('/') ||
		trimmed.startsWith('./') ||
		trimmed.startsWith('../') ||
		trimmed.startsWith('file://')

	if (isLocalOrFileProtocol) {
		return trimmed
	}

	const isExplicitSsh = trimmed.startsWith('git@') || trimmed.startsWith('ssh://')
	if (isExplicitSsh) {
		return trimmed
	}

	const authToken = process.env.DIRPLOY_TOKEN || process.env.GITHUB_TOKEN

	const isHttpProtocol = trimmed.startsWith('https://') || trimmed.startsWith('http://')
	if (isHttpProtocol) {
		if (authToken && !trimmed.includes('@')) {
			return trimmed.replace('https://', `https://x-access-token:${authToken}@`)
		}
		return trimmed
	}

	if (options?.ssh === true) {
		return `git@github.com:${trimmed}.git`
	}

	if (options?.ssh === false) {
		if (authToken) {
			return `https://x-access-token:${authToken}@github.com/${trimmed}.git`
		}
		return `https://github.com/${trimmed}.git`
	}

	if (authToken) {
		return `https://x-access-token:${authToken}@github.com/${trimmed}.git`
	}

	if (currentRemoteUrl?.startsWith('git@github.com:')) {
		return `git@github.com:${trimmed}.git`
	}

	if (!currentRemoteUrl && hasLocalSshConfig()) {
		return `git@github.com:${trimmed}.git`
	}

	return `https://github.com/${trimmed}.git`
}

function resolveRepositoryOwner(repository: string): string {
	const parsed = parseGitHubUrl(repository)
	if (parsed) {
		return parsed.owner
	}
	const parts = repository.split('/')
	if (parts.length === 2 && parts[0]) {
		return parts[0]
	}
	return 'user'
}

async function resolveReferenceRepository(
	owner: string,
	localRepo?: string,
): Promise<string | null> {
	if (localRepo) {
		return path.resolve(localRepo)
	}
	return findLocalUserSiteRepository(owner).catch(() => null)
}

async function resolveEffectiveDomain(
	repoPath: string,
	customDomain?: string,
): Promise<string | undefined> {
	if (customDomain) {
		return customDomain
	}
	const cnameContent = await fs.readFile(path.join(repoPath, 'CNAME'), 'utf-8').catch(() => null)
	return cnameContent?.trim() || undefined
}

async function writeRootIndexPage(params: {
	repoPath: string
	owner: string
	domain?: string
	force: boolean
	strict: boolean
	onWarning?: (warning: string) => void
}): Promise<void> {
	const rootIndexPath = path.join(params.repoPath, 'index.html')
	const existingRootIndex = await fs.readFile(rootIndexPath, 'utf-8').catch(() => null)
	const isCustomIndex = existingRootIndex !== null && !isDirployGeneratedIndex(existingRootIndex)

	if (isCustomIndex) {
		if (!params.force) {
			if (params.strict) {
				throw new DirployError(
					'A custom index.html already exists at the repository root.\nUse --force to overwrite it.',
					'DEPLOYMENT_FAILED',
				)
			}
			params.onWarning?.(
				'Skipping root index.html generation because a custom index.html already exists. Use --force to overwrite it or --no-index to suppress.',
			)
			return
		}
		params.onWarning?.('Overwriting existing custom root index.html.')
	}

	const siteTitle = params.domain || `${params.owner}.github.io`
	const pathEntries = await discoverPathEntries(params.repoPath)
	const indexHtml = generateIndexHtml(pathEntries, { title: siteTitle })
	await fs.writeFile(rootIndexPath, indexHtml, 'utf-8')
}

export async function createDeploymentPlan(
	options: DeploymentOptions,
	currentRemoteUrl?: string | null,
): Promise<DeploymentPlan> {
	const validatedSource = await validateSourceDirectory(options.sourceDirectory)
	const normalizedPath = normalizeDestinationPath(options.destinationPath)
	const owner = resolveRepositoryOwner(options.repository)

	const branch = options.branch || 'main'
	const commitMessage = options.commitMessage || `chore: deploy ${normalizedPath}`
	const dryRun = Boolean(options.dryRun)
	const customDomain = options.domain || options.cname
	const siteUrl = buildSiteUrl(owner, normalizedPath, customDomain)
	const cloneUrl = resolveCloneUrl(options.repository, currentRemoteUrl, { ssh: options.ssh })
	const referenceRepo = await resolveReferenceRepository(owner, options.localRepo)

	return {
		sourceDirectory: validatedSource,
		destinationPath: normalizedPath,
		repository: options.repository,
		branch,
		commitMessage,
		dryRun,
		siteUrl,
		cloneUrl,
		owner,
		referenceRepo,
		customDomain,
		clean: options.clean !== false,
		exclude: options.exclude || [],
		nojekyll: Boolean(options.nojekyll),
		index: options.index !== false,
		force: Boolean(options.force),
	}
}

export async function deploy(options: DeploymentOptions): Promise<DeploymentResult> {
	const currentRemoteUrl = await getGitRemoteUrl().catch(() => null)
	const plan = await createDeploymentPlan(options, currentRemoteUrl)

	const maxRetries = options.maxRetries ?? 2
	let attempt = 0

	while (attempt <= maxRetries) {
		const managedRepo = await createTemporaryRepository()
		const git = options.gitClient || new DefaultGitClient(managedRepo.path)
		const synchronizer = options.synchronizer || new SafeDirectorySynchronizer()

		try {
			await git.clone(plan.cloneUrl, managedRepo.path, plan.branch, plan.referenceRepo || undefined)

			const effectiveDomain = await resolveEffectiveDomain(managedRepo.path, plan.customDomain)
			const finalSiteUrl = buildSiteUrl(plan.owner, plan.destinationPath, effectiveDomain)

			const nojekyllPath = path.join(managedRepo.path, '.nojekyll')
			const nojekyllExists = await fs
				.stat(nojekyllPath)
				.then(() => true)
				.catch(() => false)
			if (!nojekyllExists && plan.nojekyll) {
				await fs.writeFile(nojekyllPath, '')
			}

			const resolvedDestination = assertSafeDestinationInsideRepository(
				managedRepo.path,
				plan.destinationPath,
			)

			const destinationExisted = await fs
				.stat(resolvedDestination)
				.then(() => true)
				.catch(() => false)

			options.onProgress?.('synchronizing')
			await synchronizer.synchronize(plan.sourceDirectory, resolvedDestination, {
				clean: plan.clean,
				exclude: plan.exclude,
			})

			const noindexPath = path.join(resolvedDestination, '.noindex')

			if (plan.index) {
				await fs.rm(noindexPath, { force: true })
				await writeRootIndexPage({
					repoPath: managedRepo.path,
					owner: plan.owner,
					domain: effectiveDomain,
					force: plan.force,
					strict: false,
					onWarning: options.onWarning,
				})
			} else {
				await fs.writeFile(noindexPath, '')
				const rootIndexPath = path.join(managedRepo.path, 'index.html')
				const existingRootIndex = await fs.readFile(rootIndexPath, 'utf-8').catch(() => null)
				if (existingRootIndex !== null && isDirployGeneratedIndex(existingRootIndex)) {
					await writeRootIndexPage({
						repoPath: managedRepo.path,
						owner: plan.owner,
						domain: effectiveDomain,
						force: false,
						strict: false,
					})
				}
			}

			const status = await git.status()

			const warnings = await detectSubpathAssetWarnings(plan.sourceDirectory, plan.destinationPath)
			for (const warning of warnings) {
				options.onWarning?.(warning)
			}

			if (plan.dryRun) {
				return {
					changed: status.changed,
					addedFiles: status.addedFiles,
					updatedFiles: status.updatedFiles,
					removedFiles: status.removedFiles,
					repository: plan.repository,
					branch: plan.branch,
					destinationPath: plan.destinationPath,
					url: finalSiteUrl,
					isFirstDeployment: !destinationExisted,
					warnings,
				}
			}

			if (!status.changed) {
				return {
					changed: false,
					addedFiles: 0,
					updatedFiles: 0,
					removedFiles: 0,
					repository: plan.repository,
					branch: plan.branch,
					destinationPath: plan.destinationPath,
					url: finalSiteUrl,
					isFirstDeployment: !destinationExisted,
					warnings,
				}
			}

			options.onProgress?.('committing')
			await git.add(['.'])
			await git.commit(plan.commitMessage)

			options.onProgress?.('pushing')
			await git.push('origin', plan.branch)

			return {
				changed: true,
				addedFiles: status.addedFiles,
				updatedFiles: status.updatedFiles,
				removedFiles: status.removedFiles,
				repository: plan.repository,
				branch: plan.branch,
				destinationPath: plan.destinationPath,
				url: finalSiteUrl,
				isFirstDeployment: !destinationExisted,
				warnings,
			}
		} catch (error: any) {
			if (error?.code === 'PUSH_REJECTED' && attempt < maxRetries) {
				attempt++
				options.onProgress?.('retrying')
				continue
			}
			throw error
		} finally {
			await managedRepo.cleanup()
		}
	}

	throw new Error('Deployment failed: maximum retry attempts exceeded')
}

export async function rebuildIndex(options: RebuildIndexOptions): Promise<RebuildIndexResult> {
	const currentRemoteUrl = await getGitRemoteUrl().catch(() => null)
	const owner = resolveRepositoryOwner(options.repository)
	const branch = options.branch || 'main'
	const commitMessage = options.commitMessage || 'chore: update index'
	const dryRun = Boolean(options.dryRun)
	const customDomain = options.domain || options.cname
	const cloneUrl = resolveCloneUrl(options.repository, currentRemoteUrl, { ssh: options.ssh })
	const referenceRepo = await resolveReferenceRepository(owner, options.localRepo)

	const maxRetries = options.maxRetries ?? 2
	let attempt = 0

	while (attempt <= maxRetries) {
		const managedRepo = await createTemporaryRepository()
		const git = options.gitClient || new DefaultGitClient(managedRepo.path)

		try {
			await git.clone(cloneUrl, managedRepo.path, branch, referenceRepo || undefined)

			const effectiveDomain = await resolveEffectiveDomain(managedRepo.path, customDomain)
			const finalSiteUrl = buildSiteUrl(owner, '', effectiveDomain)

			await writeRootIndexPage({
				repoPath: managedRepo.path,
				owner,
				domain: effectiveDomain,
				force: Boolean(options.force),
				strict: true,
				onWarning: options.onWarning,
			})

			const status = await git.status()

			if (dryRun || !status.changed) {
				return {
					changed: status.changed,
					addedFiles: status.changed ? status.addedFiles : 0,
					updatedFiles: status.changed ? status.updatedFiles : 0,
					removedFiles: status.changed ? status.removedFiles : 0,
					repository: options.repository,
					branch,
					url: finalSiteUrl,
				}
			}

			options.onProgress?.('committing')
			await git.add(['.'])
			await git.commit(commitMessage)

			options.onProgress?.('pushing')
			await git.push('origin', branch)

			return {
				changed: true,
				addedFiles: status.addedFiles,
				updatedFiles: status.updatedFiles,
				removedFiles: status.removedFiles,
				repository: options.repository,
				branch,
				url: finalSiteUrl,
			}
		} catch (error: any) {
			if (error?.code === 'PUSH_REJECTED' && attempt < maxRetries) {
				attempt++
				options.onProgress?.('retrying')
				continue
			}
			throw error
		} finally {
			await managedRepo.cleanup()
		}
	}

	throw new Error('Index update failed: maximum retry attempts exceeded')
}
