import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import sharp from 'sharp';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, postCoverFile } from '../../lib/posts';

/** Social preview for a post: its Notion cover as an exact 1200x630 JPEG. */
export const getStaticPaths: GetStaticPaths = async () => {
	const posts = await getCollection('blog');
	return posts.flatMap((post) => {
		const file = postCoverFile(post);
		return file ? [{ params: { id: post.id }, props: { file } }] : [];
	});
};

export const GET: APIRoute = async ({ props }) => {
	// pages: 1 keeps only the first frame of animated covers; flatten fills transparency with white.
	const body = await sharp(props.file as string, { pages: 1, failOn: 'none' })
		.rotate()
		.flatten({ background: '#ffffff' })
		.resize(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, { fit: 'cover' })
		.jpeg({ quality: 82, mozjpeg: true })
		.toBuffer();
	return new Response(new Uint8Array(body), { headers: { 'Content-Type': 'image/jpeg' } });
};
