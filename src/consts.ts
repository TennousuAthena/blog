export const SITE_TITLE = 'Kiwi Blog';
export const SITE_TITLE_EN = 'Kiwi Blog';
export const SITE_AUTHOR = '奇异果';
export const SITE_COPYRIGHT = 'Kiwi.moe';
export const SITE_URL = 'https://blog.kiwi.moe';

export const SITE = {
	zh: {
		title: SITE_TITLE,
		titleEn: SITE_TITLE_EN,
		description: '随记、记录与沉淀 —— blog.kiwi.moe。文字由自己写就，偶有生成式 AI 润色。',
	},
	en: {
		title: SITE_TITLE,
		titleEn: SITE_TITLE_EN,
		description:
			'A personal notebook for notes, records, and reflections — blog.kiwi.moe. Written by me; occasionally polished with generative AI.',
	},
} as const;

export const SOCIAL = {
	github: 'https://github.com/tennousuAthena/blog',
	twitter: 'https://twitter.com',
	rss: '/rss.xml',
};

/**
 * CWD comment system — https://cwd.js.org/
 * Builds for the production site default to the deployed API; PUBLIC_CWD_* env vars override.
 * An empty apiBaseUrl (dev and preview default) shows a setup hint instead of the widget,
 * so preview deployments cannot post into live threads.
 */
export const CWD = {
	apiBaseUrl:
		import.meta.env.PUBLIC_CWD_API_BASE_URL ??
		(import.meta.env.SITE === SITE_URL ? `${SITE_URL}/api/cwd` : ''),
	siteId: import.meta.env.PUBLIC_CWD_SITE_ID ?? 'mojian',
	/** Lock widget version for stability */
	widgetVersion: '0.2.2',
};
