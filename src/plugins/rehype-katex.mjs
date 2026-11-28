import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic';
import { toText } from 'hast-util-to-text';
import katex from 'katex';
import { SKIP, visitParents } from 'unist-util-visit-parents';

/**
 * Rehype plugin rendering remark-math nodes with the installed KaTeX 0.19+ package
 * so CSS/font versions match and non-Latin Unicode symbols (e.g. ₹) obey strict: false.
 */
export default function rehypeKatexPlugin(options = {}) {
	return function transform(tree, file) {
		visitParents(tree, 'element', function (element, parents) {
			const classes = Array.isArray(element.properties?.className)
				? element.properties.className
				: [];
			const languageMath = classes.includes('language-math');
			const mathDisplay = classes.includes('math-display');
			const mathInline = classes.includes('math-inline');
			let displayMode = mathDisplay;

			if (!languageMath && !mathDisplay && !mathInline) {
				return;
			}

			let parent = parents[parents.length - 1];
			let scope = element;

			if (
				element.tagName === 'code' &&
				languageMath &&
				parent &&
				parent.type === 'element' &&
				parent.tagName === 'pre'
			) {
				scope = parent;
				parent = parents[parents.length - 2];
				displayMode = true;
			}

			if (!parent) return;

			const value = toText(scope, { whitespace: 'pre' });
			let result;

			try {
				result = katex.renderToString(value, {
					...options,
					displayMode,
					throwOnError: true,
				});
			} catch (error) {
				const cause = error instanceof Error ? error : new Error(String(error));
				file.message('Could not render math with KaTeX', {
					ancestors: [...parents, element],
					cause,
					place: element.position,
					ruleId: cause.name.toLowerCase(),
					source: 'rehype-katex-local',
				});
				try {
					result = katex.renderToString(value, {
						...options,
						displayMode,
						strict: 'ignore',
						throwOnError: false,
					});
				} catch {
					result = [
						{
							type: 'element',
							tagName: 'span',
							properties: {
								className: ['katex-error'],
								style: `color:${options.errorColor || '#cc0000'}`,
								title: String(error),
							},
							children: [{ type: 'text', value }],
						},
					];
				}
			}

			if (typeof result === 'string') {
				result = fromHtmlIsomorphic(result, { fragment: true }).children;
			}

			const index = parent.children.indexOf(scope);
			parent.children.splice(index, 1, ...result);
			return SKIP;
		});
	};
}
