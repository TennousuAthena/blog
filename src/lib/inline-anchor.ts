/**
 * Inline (highlight) comments are stored in the stock CWD API without schema
 * changes: every root comment starts with a Markdown quote that links to the
 * block it was made on,
 *
 *   > [quoted text](<post url>#b-<blockHash>-<offset>)
 *
 *   comment body
 *
 * so the admin panel and notifications show the quote and link to the passage,
 * and the client can find it again after the article is edited.
 */

export const MAX_QUOTE_LENGTH = 200;

export interface Anchor {
	/** Hash of the block's normalized text when the comment was written. */
	block: string;
	/** Offset of the quote inside the block's normalized text. */
	offset: number;
	/** The quoted text, whitespace-normalized. */
	exact: string;
}

export interface BlockText {
	id: string;
	text: string;
}

export interface Located {
	index: number;
	start: number;
	end: number;
}

export function normalizeText(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/** FNV-1a, base36. Stable id for a block as long as its text is unchanged. */
export function hashText(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

const MD_SPECIAL = /[\\[\]*_`<>&~]/g;

export function encodeContent(anchor: Anchor, body: string, pageUrl = ''): string {
	const quote = anchor.exact.replace(MD_SPECIAL, '\\$&');
	const page = encodeURI(pageUrl.split('#')[0]).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
	return `> [${quote}](${page}#b-${anchor.block}-${anchor.offset})\n\n${body.trim()}`;
}

const HEAD = /^> \[((?:\\.|[^\\\]\n])*)\]\([^\s()#]*#b-([a-z0-9]+)-(\d+)\)[ \t]*(?:\r?\n|$)/;

export function decodeContent(content: string): { anchor: Anchor | null; body: string } {
	const match = HEAD.exec(content);
	if (!match) return { anchor: null, body: content.trim() };
	return {
		anchor: {
			exact: match[1].replace(/\\(.)/g, '$1'),
			block: match[2],
			offset: Number(match[3]),
		},
		body: content.slice(match[0].length).trim(),
	};
}

function nearest(text: string, exact: string, offset: number): number {
	let best = -1;
	for (let i = text.indexOf(exact); i !== -1; i = text.indexOf(exact, i + 1)) {
		if (best === -1 || Math.abs(i - offset) < Math.abs(best - offset)) best = i;
	}
	return best;
}

/**
 * Find the quote again: the original block at the original offset, then
 * anywhere in that block, then the first block that still contains the text.
 */
export function locate(blocks: BlockText[], anchor: Anchor): Located | null {
	if (!anchor.exact) return null;
	const hit = (index: number, start: number): Located => ({
		index,
		start,
		end: start + anchor.exact.length,
	});
	const home = blocks.findIndex((b) => b.id === anchor.block);
	if (home !== -1) {
		const start = nearest(blocks[home].text, anchor.exact, anchor.offset);
		if (start !== -1) return hit(home, start);
	}
	for (let i = 0; i < blocks.length; i++) {
		const start = blocks[i].text.indexOf(anchor.exact);
		if (start !== -1) return hit(i, start);
	}
	return null;
}
