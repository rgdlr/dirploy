import './style.css'

const copyButtons = document.querySelectorAll('[data-copy-target]')
const copyStatus = document.getElementById('copy-status')
const menuToggle = document.querySelector('.menu-toggle')
const siteMenu = document.getElementById('site-menu')
const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'))
const tabPanels = document.querySelectorAll('[role="tabpanel"]')

copyButtons.forEach((button) => {
	button.addEventListener('click', async () => {
		const target = document.getElementById(button.dataset.copyTarget)
		if (!target || !navigator.clipboard) return
		try {
			await navigator.clipboard.writeText(target.textContent.trim())
			button.textContent = 'Copied'
			button.dataset.copied = 'true'
			if (copyStatus) copyStatus.textContent = 'Copied to clipboard'
			setTimeout(() => {
				button.textContent = 'Copy'
				delete button.dataset.copied
				if (copyStatus) copyStatus.textContent = ''
			}, 1600)
		} catch {
			if (copyStatus) copyStatus.textContent = 'Copy failed'
		}
	})
})

if (menuToggle && siteMenu) {
	const closeMenu = () => {
		siteMenu.hidden = true
		menuToggle.setAttribute('aria-expanded', 'false')
		menuToggle.focus()
	}

	menuToggle.addEventListener('click', () => {
		if (siteMenu.hidden) {
			siteMenu.hidden = false
			menuToggle.setAttribute('aria-expanded', 'true')
			const firstLink = siteMenu.querySelector('a')
			if (firstLink) firstLink.focus()
		} else {
			closeMenu()
		}
	})

	siteMenu.addEventListener('click', (event) => {
		if (event.target === siteMenu || event.target.closest('a')) {
			closeMenu()
		}
	})

	document.addEventListener('click', (event) => {
		if (
			!siteMenu.hidden &&
			!siteMenu.contains(event.target) &&
			!menuToggle.contains(event.target)
		) {
			closeMenu()
		}
	})

	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && !siteMenu.hidden) {
			closeMenu()
		}
	})
}

const activateTab = (nextTab) => {
	const targetPanelId = nextTab.getAttribute('aria-controls')
	tabButtons.forEach((tab) => {
		const selected = tab === nextTab
		tab.setAttribute('aria-selected', String(selected))
		tab.tabIndex = selected ? 0 : -1
	})
	tabPanels.forEach((panel) => {
		panel.hidden = panel.id !== targetPanelId
	})
}

tabButtons.forEach((tab, index) => {
	tab.addEventListener('click', () => activateTab(tab))

	tab.addEventListener('keydown', (event) => {
		let nextIndex = -1
		if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabButtons.length
		if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabButtons.length) % tabButtons.length
		if (event.key === 'Home') nextIndex = 0
		if (event.key === 'End') nextIndex = tabButtons.length - 1
		if (nextIndex === -1) return
		event.preventDefault()
		const nextTab = tabButtons[nextIndex]
		activateTab(nextTab)
		nextTab.focus()
	})
})
