import {
	MAX_QUOTE_LENGTH,
	decodeContent,
	encodeContent,
	hashText,
	locate,
	type Anchor,
	type Located,
} from '../lib/inline-anchor';

interface RawComment {
	id: number;
	name: string;
	contentText: string;
	created: number;
	avatar?: string;
	replyToAuthor?: string;
	replies?: RawComment[];
}

interface Root {
	comment: RawComment;
	body: string;
}

interface Thread {
	key: string;
	/** `<block>-<offset>` of every comment merged into this thread; matches the quote link fragment. */
	ids: string[];
	exact: string;
	anchor: Anchor | null;
	loc: Located | null;
	roots: Root[];
}

interface Block {
	el: HTMLElement;
	id: string;
	text: string;
	/** DOM position of every character of `text`. */
	map: [Text, number][];
}

const BLOCKS = 'p, li, h2, h3, h4, h5, h6, td, th';
const SKIP = 'pre, figure, svg, .mermaid, .katex, .ic-ui';
const USER_KEY = 'cwd_user_info';
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
	render(container: HTMLElement, options: Record<string, unknown>): string;
	reset(id: string): void;
	remove(id: string): void;
}

let turnstileScript: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
	turnstileScript ??= new Promise<Turnstile>((resolve, reject) => {
		const ready = () => (window as unknown as { turnstile?: Turnstile }).turnstile;
		if (ready()) return resolve(ready()!);
		const script = document.createElement('script');
		script.src = TURNSTILE_SRC;
		script.async = true;
		script.addEventListener('load', () => (ready() ? resolve(ready()!) : reject(new Error('turnstile'))));
		script.addEventListener('error', () => reject(new Error('turnstile')));
		document.head.append(script);
	}).catch((error) => {
		turnstileScript = null;
		throw error;
	});
	return turnstileScript;
}

const config = document.querySelector<HTMLElement>('[data-ic-config]');
const scope = document.querySelector<HTMLElement>('[data-ic-scope]');
const prose = document.querySelector<HTMLElement>('[data-ic-prose]');

if (config && scope && prose) init(config, scope, prose);

function init(config: HTMLElement, scope: HTMLElement, prose: HTMLElement) {
	const api = (config.dataset.api ?? '').replace(/\/+$/, '');
	const siteId = config.dataset.site ?? '';
	const slug = config.dataset.slug ?? '';
	const postTitle = config.dataset.title ?? '';
	const lang = config.dataset.lang ?? 'zh';
	const t: Record<string, string> = JSON.parse(config.dataset.strings ?? '{}');
	const dateFormat = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' });

	let threads: Thread[] = [];
	let draft: Thread | null = null;
	let open: { threads: Thread[]; anchorEl: Element | null; opener: HTMLElement | null } | null = null;
	let replyTo: RawComment | null = null;
	let needsAdminKey = false;
	let editingUser = false;
	/** Turnstile site key from the API config; empty when the backend does not require it. */
	let siteKey = '';
	const challenge: { id: string | null; token: string; waiting: ((token: string) => void)[] } = {
		id: null,
		token: '',
		waiting: [],
	};

	function setToken(token: string) {
		challenge.token = token;
		if (token) challenge.waiting.splice(0).forEach((resolve) => resolve(token));
	}

	/** Runs the Turnstile challenge for the current form; it only shows itself if interaction is needed. */
	async function mountChallenge(container: HTMLElement) {
		try {
			const turnstile = await loadTurnstile();
			if (challenge.id) turnstile.remove(challenge.id);
			challenge.id = null;
			setToken('');
			if (!container.isConnected) return;
			challenge.id = turnstile.render(container, {
				sitekey: siteKey,
				action: 'comment',
				size: 'flexible',
				appearance: 'interaction-only',
				theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
				callback: setToken,
				'expired-callback': () => setToken(''),
				'timeout-callback': () => setToken(''),
				'error-callback': () => setToken(''),
			});
		} catch (error) {
			console.warn('[inline-comments]', error);
		}
	}

	function resetChallenge() {
		setToken('');
		if (challenge.id) (window as unknown as { turnstile?: Turnstile }).turnstile?.reset(challenge.id);
	}

	/** The current token, waiting up to 15s for a challenge that is still running. */
	function challengeToken(): Promise<string> {
		if (challenge.token) return Promise.resolve(challenge.token);
		return new Promise((resolve) => {
			challenge.waiting.push(resolve);
			setTimeout(() => resolve(''), 15000);
		});
	}

	const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (text) node.textContent = text;
		return node;
	};
	const icon = (name: string) =>
		config.querySelector<HTMLTemplateElement>(`template[data-ic-icon="${name}"]`)!.content.cloneNode(true);

	const rail = el('div', 'ic-rail ic-ui');
	scope.append(rail);
	const addButton = el('button', 'ic-add ic-ui');
	addButton.type = 'button';
	addButton.setAttribute('aria-label', t.add);
	addButton.append(icon('add'));
	addButton.hidden = true;
	const backdrop = el('div', 'ic-backdrop ic-ui');
	backdrop.hidden = true;
	const panel = el('div', 'ic-panel ic-ui');
	panel.setAttribute('role', 'dialog');
	panel.tabIndex = -1;
	panel.hidden = true;
	const orphanButton = el('button', 'ic-orphans ic-ui');
	orphanButton.type = 'button';
	orphanButton.hidden = true;
	scope.after(orphanButton);
	document.body.append(addButton, backdrop, panel);

	// ---- text mapping -------------------------------------------------------

	function isSkipped(node: Node): boolean {
		const parent = node instanceof Element ? node : node.parentElement;
		return !parent || Boolean(parent.closest(SKIP));
	}

	function blockOf(node: Node): HTMLElement | null {
		if (isSkipped(node)) return null;
		const parent = node instanceof Element ? node : node.parentElement;
		const block = parent?.closest<HTMLElement>(BLOCKS) ?? null;
		return block && prose.contains(block) ? block : null;
	}

	function mapBlock(blockEl: HTMLElement): Block {
		const map: [Text, number][] = [];
		let text = '';
		const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
			if (isSkipped(node)) continue;
			const data = node.data;
			for (let i = 0; i < data.length; i++) {
				if (/\s/.test(data[i])) {
					if (!text || text.endsWith(' ')) continue;
					text += ' ';
				} else {
					text += data[i];
				}
				map.push([node, i]);
			}
		}
		if (text.endsWith(' ')) {
			text = text.slice(0, -1);
			map.pop();
		}
		return { el: blockEl, id: hashText(text), text, map };
	}

	function allBlocks(): Block[] {
		return Array.from(prose.querySelectorAll<HTMLElement>(BLOCKS))
			.filter((b) => !isSkipped(b))
			.map(mapBlock);
	}

	// ---- highlights ---------------------------------------------------------

	const markFor = (key: string) =>
		Array.from(prose.querySelectorAll<HTMLElement>('mark.ic-mark')).find((mark) => mark.dataset.ic === key) ?? null;

	function clearMarks() {
		const parents = new Set<Node>();
		prose.querySelectorAll('mark.ic-mark').forEach((mark) => {
			if (mark.parentNode) parents.add(mark.parentNode);
			mark.replaceWith(...Array.from(mark.childNodes));
		});
		parents.forEach((p) => p.normalize());
	}

	function wrap(blockEl: HTMLElement, start: number, end: number, thread: Thread, className: string) {
		const { map } = mapBlock(blockEl);
		const segments: { node: Text; from: number; to: number }[] = [];
		for (const [node, offset] of map.slice(start, end)) {
			const last = segments[segments.length - 1];
			if (last && last.node === node) last.to = offset + 1;
			else segments.push({ node, from: offset, to: offset + 1 });
		}
		const marks: HTMLElement[] = [];
		for (const seg of segments.reverse()) {
			const range = document.createRange();
			range.setStart(seg.node, seg.from);
			range.setEnd(seg.node, seg.to);
			const mark = el('mark', className);
			mark.dataset.ic = thread.key;
			range.surroundContents(mark);
			marks.unshift(mark);
		}
		if (marks[0]) {
			marks[0].tabIndex = 0;
			marks[0].setAttribute('role', 'button');
			marks[0].setAttribute('aria-label', countLabel(thread));
		}
	}

	const commentCount = (thread: Thread) =>
		thread.roots.reduce((n, r) => n + 1 + (r.comment.replies?.length ?? 0), 0);
	const countLabel = (thread: Thread) => t.count.replace('{n}', String(commentCount(thread)));

	function render() {
		clearMarks();
		const blocks = allBlocks();
		const byKey = new Map<string, Thread>();
		const orphans: Thread[] = [];
		for (const thread of threads) {
			thread.loc = thread.anchor ? locate(blocks, thread.anchor) : null;
			thread.key = thread.loc
				? `${thread.loc.index}:${thread.loc.start}:${thread.loc.end}`
				: `gone:${thread.anchor ? `${thread.anchor.block}:${thread.anchor.offset}:${thread.anchor.exact}` : thread.roots[0].comment.id}`;
			const same = byKey.get(thread.key);
			if (same) {
				same.roots.push(...thread.roots);
				same.ids.push(...thread.ids);
			} else {
				byKey.set(thread.key, thread);
				if (!thread.loc) orphans.push(thread);
			}
		}
		const located = Array.from(byKey.values()).filter((thread) => thread.loc);
		threads = [...located, ...orphans];
		for (const thread of threads) thread.roots.sort((a, b) => a.comment.created - b.comment.created);
		// Longest first, so a highlight inside another one ends up as the inner mark.
		const length = (thread: Thread) => thread.loc!.end - thread.loc!.start;
		for (const thread of [...located].sort((a, b) => length(b) - length(a))) {
			wrap(blocks[thread.loc!.index].el, thread.loc!.start, thread.loc!.end, thread, 'ic-mark');
		}
		if (draft?.loc) {
			wrap(blocks[draft.loc.index].el, draft.loc.start, draft.loc.end, draft, 'ic-mark ic-mark--draft');
		}

		orphanButton.hidden = orphans.length === 0;
		orphanButton.textContent = `${t.orphans} · ${orphans.length}`;
		railState = { blocks, located };
		renderRail();
	}

	let railState: { blocks: Block[]; located: Thread[] } = { blocks: [], located: [] };

	function renderRail() {
		const { blocks, located } = railState;
		rail.replaceChildren();
		const byBlock = new Map<number, Thread[]>();
		for (const thread of located) {
			const list = byBlock.get(thread.loc!.index) ?? [];
			list.push(thread);
			byBlock.set(thread.loc!.index, list);
		}
		const top = scope.getBoundingClientRect().top;
		for (const [index, list] of byBlock) {
			list.sort((a, b) => a.loc!.start - b.loc!.start);
			const first = blocks[index].el.querySelector(`mark.ic-mark:not(.ic-mark--draft)`);
			if (!first) continue;
			const button = el('button', 'ic-rail__item');
			button.type = 'button';
			const total = list.reduce((n, thread) => n + commentCount(thread), 0);
			button.setAttribute('aria-label', t.count.replace('{n}', String(total)));
			button.style.top = `${Math.round(first.getClientRects()[0].top - top)}px`;
			const seen = new Set<string>();
			for (const thread of list) {
				for (const root of thread.roots) {
					for (const c of [root.comment, ...(root.comment.replies ?? [])]) {
						if (seen.size >= 3 || seen.has(c.name)) continue;
						seen.add(c.name);
						button.append(avatar(c));
					}
				}
			}
			button.addEventListener('click', () => openPanel(list, first, button));
			rail.append(button);
		}
	}

	function avatar(comment: RawComment): HTMLElement {
		const img = el('img', 'ic-avatar');
		img.alt = '';
		img.loading = 'lazy';
		img.referrerPolicy = 'no-referrer';
		if (comment.avatar) img.src = comment.avatar;
		return img;
	}

	// ---- data ---------------------------------------------------------------

	async function load() {
		const roots: RawComment[] = [];
		for (let page = 1; page <= 10; page++) {
			const params = new URLSearchParams({ post_slug: slug, page: String(page), limit: '50' });
			if (siteId) params.set('site_id', siteId);
			const res = await fetch(`${api}/api/comments?${params}`);
			if (!res.ok) throw new Error(`comments ${res.status}`);
			const json = await res.json();
			roots.push(...(json.data ?? []));
			if (page >= (json.pagination?.total ?? 1)) break;
		}
		threads = roots.map((comment) => {
			const { anchor, body } = decodeContent(comment.contentText ?? '');
			const ids = anchor ? [`${anchor.block}-${anchor.offset}`] : [];
			return { key: '', ids, exact: anchor?.exact ?? '', anchor, loc: null, roots: [{ comment, body }] };
		});
		render();
	}

	function loadUser(): { name: string; email: string; url: string } {
		try {
			const saved = JSON.parse(localStorage.getItem(USER_KEY) ?? '{}');
			return { name: saved.name ?? '', email: saved.email ?? '', url: saved.url ?? '' };
		} catch {
			return { name: '', email: '', url: '' };
		}
	}

	// ---- panel --------------------------------------------------------------

	function openPanel(list: Thread[], anchorEl: Element | null, opener: HTMLElement | null) {
		// Same discussion again (e.g. its highlight was clicked while composing): keep the form as it is.
		if (open && open.threads.length === list.length && open.threads.every((thread, i) => thread === list[i])) return;
		open = { threads: list, anchorEl, opener };
		replyTo = null;
		needsAdminKey = false;
		editingUser = false;
		// Drop the previous discussion's form so its unsent text is not carried over.
		panel.replaceChildren();
		renderPanel();
		backdrop.hidden = false;
		panel.hidden = false;
		positionPanel();
		setActive();
		// Bottom sheet: keep the quoted passage visible above it.
		if (isSheet()) {
			if (anchorEl && prose.contains(anchorEl)) anchorEl.scrollIntoView({ block: 'start' });
		} else {
			panel.scrollIntoView({ block: 'nearest' });
		}
		const field = panel.querySelector<HTMLElement>(draft ? 'textarea' : '.ic-panel__close');
		(field ?? panel).focus({ preventScroll: true });
	}

	function closePanel(restoreFocus = true) {
		if (!open) return;
		const { opener } = open;
		open = null;
		panel.hidden = true;
		backdrop.hidden = true;
		if (draft) {
			draft = null;
			render();
		}
		setActive();
		if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
	}

	function setActive() {
		const keys = new Set(open?.threads.map((thread) => thread.key));
		prose.querySelectorAll<HTMLElement>('mark.ic-mark').forEach((mark) => {
			mark.toggleAttribute('data-active', keys.has(mark.dataset.ic ?? ''));
		});
	}

	const isSheet = () => matchMedia('(max-width: 639px)').matches;

	function positionPanel() {
		if (!open || isSheet()) {
			panel.style.top = panel.style.left = '';
			return;
		}
		const anchor = open.anchorEl?.isConnected ? open.anchorEl : scope;
		const rects = anchor.getClientRects();
		const rect = rects[rects.length - 1] ?? anchor.getBoundingClientRect();
		const width = panel.offsetWidth;
		const left = Math.max(16, Math.min(rect.left, document.documentElement.clientWidth - width - 16));
		panel.style.left = `${Math.round(left + scrollX)}px`;
		panel.style.top = `${Math.round(rect.bottom + scrollY + 8)}px`;
	}

	function commentItem(comment: RawComment, body: string, isReply: boolean): HTMLElement {
		const item = el('li', isReply ? 'ic-item ic-item--reply' : 'ic-item');
		const head = el('div', 'ic-item__head');
		head.append(el('span', 'ic-item__name', comment.name), el('time', '', dateFormat.format(new Date(comment.created))));
		const reply = el('button', 'ic-item__reply', t.reply);
		reply.type = 'button';
		reply.addEventListener('click', () => {
			replyTo = comment;
			renderPanel();
			panel.querySelector('textarea')?.focus();
		});
		head.append(reply);
		item.append(avatar(comment), head, el('p', 'ic-item__body', body));
		return item;
	}

	function renderPanel() {
		if (!open) return;
		const typed = (name: string) =>
			panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value;
		const kept = { content: typed('content') ?? '', name: typed('name'), email: typed('email') };
		panel.replaceChildren();
		const close = el('button', 'ic-panel__close');
		close.type = 'button';
		close.setAttribute('aria-label', t.close);
		close.append(icon('close'));
		close.addEventListener('click', () => closePanel());
		panel.append(close);

		for (const thread of open.threads) {
			const section = el('section', 'ic-thread');
			if (thread.exact) section.append(el('p', 'ic-quote', thread.exact));
			if (thread.roots.length) {
				const list = el('ul', 'ic-list');
				for (const root of thread.roots) {
					list.append(commentItem(root.comment, root.body, false));
					for (const reply of root.comment.replies ?? []) {
						list.append(commentItem(reply, decodeContent(reply.contentText ?? '').body, true));
					}
				}
				section.append(list);
			}
			panel.append(section);
		}
		panel.append(renderForm(kept));
	}

	function renderForm(kept: { content: string; name?: string; email?: string }): HTMLFormElement {
		const form = el('form', 'ic-form');
		const saved = loadUser();
		// What the reader typed in this panel wins over the remembered identity.
		const user = { ...saved, name: kept.name ?? saved.name, email: kept.email ?? saved.email };
		// A thread whose passage is gone can only be replied to, not extended.
		const target = open!.threads[0];
		if (!replyTo && !target.loc) replyTo = target.roots[0]?.comment ?? null;

		if (replyTo) {
			const to = el('div', 'ic-form__to', `${t.reply} ${replyTo.name}`);
			if (target.loc) {
				const cancel = el('button');
				cancel.type = 'button';
				cancel.setAttribute('aria-label', t.close);
				cancel.append(icon('close'));
				cancel.addEventListener('click', () => {
					replyTo = null;
					renderPanel();
				});
				to.append(cancel);
			}
			form.append(to);
		}

		const textarea = el('textarea');
		textarea.name = 'content';
		textarea.required = true;
		textarea.maxLength = 2000;
		textarea.placeholder = t.placeholder;
		textarea.setAttribute('aria-label', t.placeholder);
		textarea.value = kept.content;
		form.append(textarea);

		const input = (name: string, type: string, label: string, value: string, autocomplete: string) => {
			const field = el('input');
			field.name = name;
			field.type = type;
			field.required = true;
			field.placeholder = label;
			field.setAttribute('aria-label', label);
			field.value = value;
			field.setAttribute('autocomplete', autocomplete);
			return field;
		};
		const known = Boolean(saved.name && saved.email) && !editingUser;
		const nameField = input('name', 'text', t.name, user.name, 'nickname');
		const emailField = input('email', 'email', t.email, user.email, 'email');
		nameField.hidden = emailField.hidden = known;
		form.append(nameField, emailField);
		if (needsAdminKey) {
			const key = input('adminToken', 'password', t.adminKey, '', 'off');
			key.classList.add('ic-form__wide');
			form.append(key);
		}

		const holder = el('div', 'ic-form__challenge');
		form.append(holder);
		if (siteKey) queueMicrotask(() => mountChallenge(holder));

		const message = el('p', 'ic-form__msg');
		message.setAttribute('role', 'status');
		const submit = el('button', 'ic-form__submit', t.submit);
		submit.type = 'submit';
		form.append(message);
		if (known) {
			// Identity is remembered; show it as a quiet control that reveals the fields.
			const who = el('button', 'ic-form__user', user.name);
			who.type = 'button';
			who.addEventListener('click', () => {
				editingUser = true;
				renderPanel();
				panel.querySelector<HTMLElement>('input[name="name"]')?.focus();
			});
			form.append(who);
		}
		form.append(submit);

		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			const data = new FormData(form);
			const body = String(data.get('content') ?? '').trim();
			const name = String(data.get('name') ?? '').trim();
			const email = String(data.get('email') ?? '').trim();
			if (!body || !name || !email) return;
			const anchor = target.anchor;
			const payload: Record<string, unknown> = {
				post_slug: slug,
				site_id: siteId || undefined,
				post_title: postTitle,
				post_url: location.origin + location.pathname,
				name,
				email,
				url: user.url || undefined,
				content: replyTo || !anchor ? body : encodeContent(anchor, body, location.origin + location.pathname),
			};
			if (replyTo) payload.parent_id = replyTo.id;
			const adminToken = String(data.get('adminToken') ?? '');
			if (adminToken) payload.adminToken = adminToken;

			submit.disabled = true;
			message.textContent = '';
			try {
				if (siteKey) {
					const token = await challengeToken();
					if (!token) {
						message.textContent = t.verifying;
						return;
					}
					payload.turnstileToken = token;
				}
				const res = await fetch(`${api}/api/comments`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(payload),
				});
				const json = await res.json().catch(() => ({}));
				// Tokens are single-use; get a fresh one unless the server did not redeem it.
				if (json.turnstileConsumed !== false) resetChallenge();
				if (!res.ok) {
					if (res.status === 401 && json.requireAuth && !needsAdminKey) {
						needsAdminKey = true;
						renderPanel();
						panel.querySelector<HTMLElement>('input[name="adminToken"]')?.focus();
						return;
					}
					message.textContent = json.message || t.error;
					return;
				}
				try {
					localStorage.setItem(USER_KEY, JSON.stringify({ name, email, url: user.url }));
				} catch {
					/* private mode */
				}
				if (json.status === 'pending') {
					textarea.value = '';
					message.textContent = t.pending;
					return;
				}
				await reloadKeepingPanel();
			} catch {
				message.textContent = t.error;
			} finally {
				submit.disabled = false;
			}
		});
		return form;
	}

	async function reloadKeepingPanel() {
		const keys = open?.threads.map((thread) => thread.key) ?? [];
		const state = open;
		draft = null;
		await load();
		if (!state) return;
		// Same order as before, so the composer keeps targeting the passage the reader opened.
		const list = keys.flatMap((key) => threads.find((thread) => thread.key === key) ?? []);
		if (!list.length) return closePanel(false);
		const mark = markFor(list[0].key);
		open = { threads: list, anchorEl: mark ?? state.anchorEl, opener: mark ?? state.opener };
		replyTo = null;
		needsAdminKey = false;
		editingUser = false;
		panel.querySelector('textarea')!.value = '';
		renderPanel();
		positionPanel();
		setActive();
		panel.focus({ preventScroll: true });
	}

	// ---- selection ----------------------------------------------------------

	function selectionAnchor(): { thread: Thread; rect: DOMRect } | null {
		const selection = getSelection();
		if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
		const range = selection.getRangeAt(0);
		const blockEl = blockOf(range.startContainer);
		if (!blockEl) return null;

		const block = mapBlock(blockEl);
		let start = -1;
		let end = -1;
		block.map.forEach(([node, offset], i) => {
			if (range.comparePoint(node, offset) >= 0 && range.comparePoint(node, offset + 1) <= 0) {
				if (start === -1) start = i;
				end = i + 1;
			}
		});
		if (start === -1) return null;
		while (start < end && block.text[start] === ' ') start++;
		while (end > start && block.text[end - 1] === ' ') end--;
		const exact = block.text.slice(start, end);
		if (!exact || exact.length > MAX_QUOTE_LENGTH) return null;
		// Reject selections that reach outside this block or into formulas and code blocks.
		const visible = (value: string) => value.replace(/\s+/g, '');
		if (visible(range.toString()) !== visible(exact)) return null;

		const index = allBlocks().findIndex((b) => b.el === blockEl);
		const rects = range.getClientRects();
		return {
			rect: rects[rects.length - 1] ?? range.getBoundingClientRect(),
			thread: {
				key: `${index}:${start}:${end}`,
				ids: [],
				exact,
				anchor: { block: block.id, offset: start, exact },
				loc: { index, start, end },
				roots: [],
			},
		};
	}

	let pending: Thread | null = null;
	let pointerDown = false;
	let pressingAdd = false;

	function updateAddButton() {
		if (pressingAdd) return;
		const found = pointerDown || open ? null : selectionAnchor();
		pending = found?.thread ?? null;
		addButton.hidden = !found;
		if (!found) return;
		const below = matchMedia('(pointer: coarse)').matches;
		const { rect } = found;
		const top = below ? rect.bottom + 8 : rect.top - 48;
		const left = Math.max(16, Math.min(rect.right - 20, document.documentElement.clientWidth - 56));
		addButton.style.top = `${Math.round(top + scrollY)}px`;
		addButton.style.left = `${Math.round(left + scrollX)}px`;
	}

	document.addEventListener('pointerdown', (event) => {
		const target = event.target as Element;
		if (!target.closest('.ic-add')) pointerDown = true;
		if (open && !target.closest('.ic-panel, .ic-add, .ic-rail, mark.ic-mark')) closePanel(false);
	});
	const pointerEnd = (event: Event) => {
		pointerDown = false;
		if (!(event.target as Element).closest?.('.ic-add')) pressingAdd = false;
		setTimeout(updateAddButton);
	};
	document.addEventListener('pointerup', pointerEnd);
	document.addEventListener('pointercancel', pointerEnd);
	document.addEventListener('selectionchange', () => {
		if (!pointerDown) updateAddButton();
	});

	// Keep the selection alive while the button is pressed.
	addButton.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		pressingAdd = true;
	});
	addButton.addEventListener('click', () => {
		pressingAdd = false;
		if (!pending) return;
		const existing = threads.find((thread) => thread.key === pending!.key);
		draft = existing ? null : pending;
		pending = null;
		addButton.hidden = true;
		getSelection()?.removeAllRanges();
		if (draft) render();
		const key = (existing ?? draft)!.key;
		const mark = markFor(key);
		openPanel([existing ?? draft!], mark, null);
		panel.querySelector('textarea')?.focus({ preventScroll: true });
	});

	/** Opens every discussion whose highlight covers this mark, innermost first. */
	function openFromMark(mark: HTMLElement) {
		const list: Thread[] = [];
		for (let m: HTMLElement | null = mark; m; m = m.parentElement?.closest<HTMLElement>('mark.ic-mark') ?? null) {
			const thread = threads.find((item) => item.key === m!.dataset.ic);
			if (thread && !list.includes(thread)) list.push(thread);
		}
		if (list.length) openPanel(list, mark, markFor(list[0].key));
	}

	prose.addEventListener('click', (event) => {
		const mark = (event.target as Element).closest<HTMLElement>('mark.ic-mark:not(.ic-mark--draft)');
		if (!mark || !getSelection()?.isCollapsed) return;
		if (mark.closest('a')) {
			// A linked part still follows the link, unless the whole highlight is link text
			// and a plain click is the only way to reach the discussion.
			const parts = Array.from(prose.querySelectorAll<HTMLElement>('mark.ic-mark')).filter(
				(part) => part.dataset.ic === mark.dataset.ic,
			);
			const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
			if (modified || parts.some((part) => !part.closest('a'))) return;
			event.preventDefault();
		}
		openFromMark(mark);
	});
	prose.addEventListener('keydown', (event) => {
		const mark = (event.target as Element).closest<HTMLElement>('mark.ic-mark[role="button"]');
		if (!mark || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		openFromMark(mark);
	});
	orphanButton.addEventListener('click', () => {
		openPanel(threads.filter((thread) => !thread.loc), orphanButton, orphanButton);
	});
	backdrop.addEventListener('click', () => closePanel(false));
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && open) closePanel();
	});

	let frame = 0;
	let wasSheet = isSheet();
	new ResizeObserver(() => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			renderRail();
			positionPanel();
			// The panel just became a bottom sheet: bring the passage back above it.
			const sheet = isSheet();
			if (sheet && !wasSheet && open?.anchorEl && prose.contains(open.anchorEl)) {
				open.anchorEl.scrollIntoView({ block: 'start' });
			}
			wasSheet = sheet;
		});
	}).observe(scope);

	/** Quote links in the admin panel and notifications end in `#b-<block>-<offset>`. */
	let hashKey: string | null = null;

	function openFromHash() {
		const id = /^#b-([a-z0-9]+-\d+)$/.exec(location.hash)?.[1];
		if (!id) {
			// Navigating away from a quote link (e.g. Back) closes the discussion it opened.
			if (hashKey && open?.threads.length === 1 && open.threads[0].key === hashKey) closePanel(false);
			hashKey = null;
			return;
		}
		const thread = threads.find((item) => item.ids.includes(id));
		if (!thread) {
			closePanel(false);
			// Not public (pending review or deleted): still bring the passage's block into view.
			const block = id.slice(0, id.lastIndexOf('-'));
			allBlocks()
				.find((item) => item.id === block)
				?.el.scrollIntoView({ block: 'center' });
			return;
		}
		const anchorEl = thread.loc ? markFor(thread.key) : orphanButton;
		anchorEl?.scrollIntoView({ block: 'center' });
		openPanel([thread], anchorEl, anchorEl);
		hashKey = thread.key;
	}

	fetch(`${api}/api/config/comments`)
		.then((res) => (res.ok ? res.json() : {}))
		.then((json) => {
			siteKey = typeof json.turnstileSiteKey === 'string' ? json.turnstileSiteKey : '';
			if (!siteKey) return;
			// A form opened before the config arrived has no challenge yet.
			const holder = panel.querySelector<HTMLElement>('.ic-form__challenge');
			if (holder) mountChallenge(holder);
			else loadTurnstile().catch(() => {});
		})
		.catch(() => {});

	window.addEventListener('hashchange', openFromHash);
	load()
		.then(openFromHash)
		.catch((error) => console.warn('[inline-comments]', error));
}
