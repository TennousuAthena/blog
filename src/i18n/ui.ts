export const languages = {
	zh: '中文',
	en: 'English',
} as const;

export type Lang = keyof typeof languages;

export const defaultLang: Lang = 'zh';

export const ui = {
	zh: {
		'nav.blog': '文章',
		'nav.tags': '标签',
		'nav.about': '关于',
		'nav.rss': 'RSS',
		'nav.open': '打开导航',
		'nav.close': '关闭导航',
		'nav.main': '主导航',
		'skip': '跳到正文',
		'theme.toLight': '切换到日间模式',
		'theme.toDark': '切换到夜间模式',
		'home.latest': '最新文章',
		'home.all': '全部文章',
		'blog.title': '文章',
		'tags.title': '标签',
		'about.title': '关于这里',
		'updated': '更新于',
		'comments.title': '评论',
		'comments.setup':
			'评论系统基于 CWD。请部署你的 Cloudflare Workers API，并在环境变量中设置 PUBLIC_CWD_API_BASE_URL。',
		'comments.docs': '查看 CWD 文档',
		'404.title': '404',
		'404.message': '页面不存在，或已被移动。',
		'404.home': '回到首页',
	},
	en: {
		'nav.blog': 'Writing',
		'nav.tags': 'Tags',
		'nav.about': 'About',
		'nav.rss': 'RSS',
		'nav.open': 'Open menu',
		'nav.close': 'Close menu',
		'nav.main': 'Main',
		'skip': 'Skip to content',
		'theme.toLight': 'Switch to light mode',
		'theme.toDark': 'Switch to dark mode',
		'home.latest': 'Latest',
		'home.all': 'All posts',
		'blog.title': 'Writing',
		'tags.title': 'Tags',
		'about.title': 'About this place',
		'updated': 'Updated',
		'comments.title': 'Comments',
		'comments.setup':
			'Comments run on CWD. Deploy your Cloudflare Workers API and set PUBLIC_CWD_API_BASE_URL.',
		'404.title': '404',
		'404.message': 'Page not found, or it may have moved.',
		'404.home': 'Back to home',
		'comments.docs': 'CWD docs',
	},
} as const;

export type UiKey = keyof (typeof ui)['zh'];
