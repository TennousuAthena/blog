// @ts-check

import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import mermaid from 'astro-mermaid';

const env = loadEnv(process.env.NODE_ENV ?? 'development', process.cwd(), '');
// Cloudflare Pages production builds need no SITE variable.
const fallbackSite =
	process.env.CF_PAGES === '1' && process.env.CF_PAGES_BRANCH === 'main'
		? 'https://blog.kiwi.moe'
		: process.env.CF_PAGES_URL || 'http://localhost:4321';
const site = (env.SITE || process.env.SITE || fallbackSite).replace(/\/$/, '');

/** Neutral light palette — see DESIGN.md */
const mermaidLight = {
	darkMode: false,
	background: 'transparent',
	fontFamily: '"Geist Variable", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif',
	fontSize: '16px',
	primaryColor: '#f5f5f5',
	primaryTextColor: '#181818',
	primaryBorderColor: '#d0d0d0',
	secondaryColor: '#ececec',
	secondaryTextColor: '#181818',
	secondaryBorderColor: '#d0d0d0',
	tertiaryColor: '#ffffff',
	tertiaryTextColor: '#6a6a6a',
	tertiaryBorderColor: '#d0d0d0',
	lineColor: '#6a6a6a',
	textColor: '#181818',
	mainBkg: '#f5f5f5',
	nodeBorder: '#d0d0d0',
	clusterBkg: '#ffffff',
	clusterBorder: '#d0d0d0',
	titleColor: '#181818',
	edgeLabelBackground: '#ffffff',
	actorBkg: '#f5f5f5',
	actorBorder: '#d0d0d0',
	actorTextColor: '#181818',
	actorLineColor: '#6a6a6a',
	signalColor: '#181818',
	signalTextColor: '#181818',
	labelBoxBkgColor: '#f5f5f5',
	labelBoxBorderColor: '#d0d0d0',
	labelTextColor: '#181818',
	loopTextColor: '#181818',
	noteBkgColor: '#ececec',
	noteTextColor: '#181818',
	noteBorderColor: '#d0d0d0',
	activationBkgColor: '#ececec',
	sequenceNumberColor: '#ffffff',
};

// https://astro.build/config
/** Code theme limited to the DESIGN.md palette: ink, muted comments, accent strings. */
function codeTheme(type, ink, muted, accent) {
	return {
		name: `site-${type}`,
		type,
		colors: { 'editor.foreground': ink, 'editor.background': '#00000000' },
		tokenColors: [
			{ scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: muted } },
			{ scope: ['string', 'string.quoted', 'constant.numeric'], settings: { foreground: accent } },
		],
	};
}

export default defineConfig({
	site,
	integrations: [
		// Mermaid must run before other markdown-processing integrations
		mermaid({
			theme: 'base',
			// Site-owned theme bridge handles light/dark with site tokens
			autoTheme: false,
			enableLog: false,
			mermaidConfig: {
				// Keep the pre-12 look: Mermaid 12 defaults to "neo" (shadows), 120px wrapping and uniform node width
				look: 'classic',
				themeVariables: mermaidLight,
				flowchart: {
					curve: 'basis',
					padding: 14,
					htmlLabels: true,
					wrappingWidth: 200,
					minNodeWidth: 0,
				},
				sequence: {
					actorMargin: 48,
					messageMargin: 36,
				},
			},
		}),
		mdx(),
		sitemap(),
	],
	i18n: {
		defaultLocale: 'zh',
		locales: ['zh', 'en'],
		routing: {
			prefixDefaultLocale: false,
		},
	},
	markdown: {
		processor: unified({
			remarkPlugins: [remarkMath],
			rehypePlugins: [rehypeKatex],
		}),
		shikiConfig: {
			themes: {
				light: codeTheme('light', '#181818', '#6a6a6a', '#0b7a6f'),
				dark: codeTheme('dark', '#f5f5f5', '#a0a0a0', '#3dbaad'),
			},
			defaultColor: false,
			wrap: true,
		},
	},
});
