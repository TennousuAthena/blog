import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeContent, encodeContent, hashText, locate, normalizeText } from '../../src/lib/inline-anchor';

const block = (text: string) => ({ id: hashText(text), text });

test('anchor: content round-trips quotes with Markdown characters', () => {
	const anchor = { block: 'abc123', offset: 7, exact: 'a [b](c) *d* `e` \\ <f> & ~g~ _h_' };
	const content = encodeContent(anchor, '  hello\n\nworld  ');
	assert.equal(content.split('\n')[0].startsWith('> ['), true);
	assert.deepEqual(decodeContent(content), { anchor, body: 'hello\n\nworld' });
});

test('anchor: content without a quote head is a plain body', () => {
	assert.deepEqual(decodeContent('> just a quote\n\nhi'), { anchor: null, body: '> just a quote\n\nhi' });
	assert.deepEqual(decodeContent(' reply '), { anchor: null, body: 'reply' });
});

test('anchor: normalizeText collapses whitespace', () => {
	assert.equal(normalizeText('  a\n\t b  c '), 'a b c');
});

test('anchor: locate prefers the original block and the occurrence nearest the offset', () => {
	const blocks = [block('foo bar foo'), block('one foo two foo three')];
	const anchor = { block: blocks[1].id, offset: 12, exact: 'foo' };
	assert.deepEqual(locate(blocks, anchor), { index: 1, start: 12, end: 15 });
	assert.deepEqual(locate(blocks, { ...anchor, offset: 3 }), { index: 1, start: 4, end: 7 });
});

test('anchor: locate falls back to any block when the original block changed', () => {
	const blocks = [block('intro'), block('edited paragraph that still says keep me here')];
	assert.deepEqual(locate(blocks, { block: 'gone', offset: 0, exact: 'keep me' }), { index: 1, start: 33, end: 40 });
});

test('anchor: locate returns null when the text is gone', () => {
	assert.equal(locate([block('nothing left')], { block: 'gone', offset: 0, exact: 'keep me' }), null);
	assert.equal(locate([block('x')], { block: hashText('x'), offset: 0, exact: '' }), null);
});

test('anchor: the quote link can carry the post URL', () => {
	const anchor = { block: 'abc123', offset: 7, exact: 'quoted' };
	const content = encodeContent(anchor, 'hi', 'https://blog.kiwi.moe/blog/a (b)/#old');
	assert.equal(content.split('\n')[0], '> [quoted](https://blog.kiwi.moe/blog/a%20%28b%29/#b-abc123-7)');
	assert.deepEqual(decodeContent(content), { anchor, body: 'hi' });
});
