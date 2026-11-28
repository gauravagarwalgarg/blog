// @ts-check

import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import remarkMath from 'remark-math';
import rehypeKatexPlugin from './src/plugins/rehype-katex.mjs';

const mathRemarkPlugins = [remarkMath];
const mathRehypePlugins = [[rehypeKatexPlugin, { strict: false }]];

// https://astro.build/config
export default defineConfig({
	site: 'https://gauravagarwal.pages.dev',
	base: '/',
	integrations: [
		mdx({
			remarkPlugins: mathRemarkPlugins,
			rehypePlugins: mathRehypePlugins,
		}),
		sitemap(),
	],
	markdown: {
		processor: unified({
			remarkPlugins: mathRemarkPlugins,
			rehypePlugins: mathRehypePlugins,
		}),
		shikiConfig: {
			themes: {
				light: 'github-light',
				dark: 'solarized-dark',
			},
			langAlias: {
				bitbake: 'ini',
			},
		},
	},
	image: {
		service: { entrypoint: 'astro/assets/services/sharp' },
	},
	prefetch: {
		prefetchAll: true,
		defaultStrategy: 'viewport',
	},
});
