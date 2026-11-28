# 🧩 Feature Reference Astro Features in Use

> Every Astro feature leveraged in this blog, how it's implemented, and why.

---

## 1. Content Collections (Type-Safe Content)

**What**: Astro's built-in system for managing structured content with TypeScript schema validation.

**Where implemented**: 
- Schema: [`src/content.config.ts`](https://github.com/gauravagarwalgarg/blog/blob/main/src/content.config.ts)
- Blog posts: `src/content/blog/*.md` / `*.mdx`
- Micro posts: `src/content/micro/*.md`

**How it works**:
```typescript
// content.config.ts
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) => z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    heroImage: z.optional(image()),  // ← validated image reference
    category: z.string().default('software-engineering'),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
  }),
});
```

**Why this matters**:
- If you forget a `title` or misspell `category`, the **build fails** not the user's browser
- TypeScript autocompletion for frontmatter fields
- Image references are validated at build time
- Default values reduce boilerplate in every post

**Astro docs**: [Content Collections](https://docs.astro.build/en/guides/content-collections/)

---

## 2. View Transitions API (SPA-like Navigation)

**What**: Native browser View Transitions for seamless page navigation without a JavaScript framework.

**Where implemented**: [`src/components/BaseHead.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/BaseHead.astro)

**How it works**:
```astro
import { ViewTransitions } from 'astro:transitions';
<!-- One line. That's it. -->
<ViewTransitions />
```

**What happens under the hood**:
1. User clicks a link
2. Astro intercepts the click (no full page reload)
3. Fetches the next page in the background
4. Diffs the DOM between current and next page
5. Animates the transition using the browser's View Transitions API
6. Updates the URL and history

**Why this matters**:
- SPA-like feel without shipping React/Vue/Svelte router (~0KB client JS for navigation)
- Dark mode state persists across navigations (no flash)
- Scroll position handled automatically
- Prefetched pages feel instant

**Astro docs**: [View Transitions](https://docs.astro.build/en/guides/view-transitions/)

---

## 3. Islands Architecture (Partial Hydration)

**What**: Render pages as static HTML, hydrate only interactive components ("islands") with JavaScript.

**Where implemented**:
- Search component: [`src/components/Search.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/Search.astro) hydrated in Header
- Dark mode toggle: [`src/components/Header.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/Header.astro) inline script
- Table of Contents: [`src/components/TableOfContents.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/TableOfContents.astro) scroll observer

**Hydration directives used**:
| Directive | Used For | Behavior |
|-----------|----------|----------|
| `client:load` | Dark mode toggle | Hydrate immediately on page load |
| `client:visible` | Search, ToC | Hydrate when scrolled into viewport |
| `client:idle` | (Future: analytics) | Hydrate when browser is idle |

**Why this matters**:
- A blog is 95% static content no reason to ship a full framework
- Only ~2KB of JS for search + dark mode toggle
- Each island is independent one failing doesn't break the page
- Lighthouse TBT (Total Blocking Time) stays at 0ms for most pages

**Astro docs**: [Islands Architecture](https://docs.astro.build/en/concepts/islands/)

---

## 4. Image Optimization (`astro:assets`)

**What**: Build-time image processing via Sharp converts, resizes, and optimizes images automatically.

**Where implemented**:
- Blog post hero images: [`src/layouts/BlogPost.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/layouts/BlogPost.astro)
- Config: [`astro.config.mjs`](https://github.com/gauravagarwalgarg/blog/blob/main/astro.config.mjs) → `image.service`

**How it works**:
```astro
import { Image } from 'astro:assets';
<Image width={960} height={480} src={heroImage} alt={title} />
```

**What happens at build time**:
1. Sharp processes the source image
2. Converts to WebP (smaller, widely supported)
3. Generates `width` and `height` attributes (prevents CLS)
4. Adds `loading="lazy"` for below-fold images
5. Outputs optimized file to `dist/`

**Why this matters**:
- Perfect CLS (Cumulative Layout Shift) score dimensions are known at build time
- 40-70% smaller file sizes vs unoptimized JPEG/PNG
- No runtime processing all done at build
- No external image CDN needed (Cloudinary, imgix, etc.)

**Astro docs**: [Images](https://docs.astro.build/en/guides/images/)

---

## 5. MDX Integration

**What**: Write Markdown with embedded JSX components interactive content inside blog posts.

**Where implemented**:
- Config: [`astro.config.mjs`](https://github.com/gauravagarwalgarg/blog/blob/main/astro.config.mjs) → `integrations: [mdx()]`
- Example post: [`src/content/blog/using-mdx.mdx`](https://github.com/gauravagarwalgarg/blog/blob/main/src/content/blog/using-mdx.mdx)

**How it works**:
```mdx
---
title: "Interactive Post"
---
import Chart from '../../components/Chart.astro';

Regular Markdown paragraph.

<Chart data={[1, 2, 3]} client:visible />

Back to regular Markdown.
```

**Why this matters**:
- Embed interactive charts, code playgrounds, polls directly in posts
- Components are Islands only hydrated when needed
- Full Markdown syntax still works (no compromise)
- Import any Astro, React, Vue, or Svelte component

**Astro docs**: [MDX](https://docs.astro.build/en/guides/integrations-guide/mdx/)

---

## 6. Prefetching

**What**: Automatically prefetch links in the viewport for instant navigation.

**Where implemented**: [`astro.config.mjs`](https://github.com/gauravagarwalgarg/blog/blob/main/astro.config.mjs)

```javascript
prefetch: {
  prefetchAll: true,
  defaultStrategy: 'viewport',
}
```

**How it works**:
1. Astro observes which links are in the viewport
2. Prefetches those pages in the background (low priority)
3. When user clicks, the page is already in browser cache
4. Combined with View Transitions → feels instant

**Why this matters**:
- Zero perceived latency for navigation
- No wasted bandwidth (only prefetches visible links)
- Works with View Transitions for seamless experience

---

## 7. Local Fonts (Zero CLS)

**What**: Self-hosted fonts loaded via Astro's font system no external requests, no layout shift.

**Where implemented**: [`astro.config.mjs`](https://github.com/gauravagarwalgarg/blog/blob/main/astro.config.mjs) → `fonts` config

```javascript
fonts: [{
  provider: fontProviders.local(),
  name: 'Atkinson',
  cssVariable: '--font-atkinson',
  options: {
    variants: [
      { src: ['./src/assets/fonts/atkinson-regular.woff'], weight: 400, display: 'swap' },
      { src: ['./src/assets/fonts/atkinson-bold.woff'], weight: 700, display: 'swap' },
    ],
  },
}]
```

**Why Atkinson Hyperlegible**:
- Designed for readability (distinguishes Il1, O0)
- Perfect for code-adjacent content
- Open source, no licensing issues
- Small file size (.woff format)

---

## 8. Sitemap & RSS

**What**: Auto-generated sitemap.xml and RSS feed for SEO and syndication.

**Where implemented**:
- Sitemap: `@astrojs/sitemap` integration (auto-generates from pages)
- RSS: [`src/pages/rss.xml.js`](https://github.com/gauravagarwalgarg/blog/blob/main/src/pages/rss.xml.js)

**Why this matters**:
- Search engines discover all pages via sitemap
- RSS readers can subscribe to your blog
- Both generated at build time zero runtime cost

---

## 9. Search (Client-Side Island)

**What**: Fuzzy search over all blog posts, loaded as an Astro Island.

**Where implemented**:
- Component: [`src/components/Search.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/Search.astro)
- Index endpoint: [`src/pages/search-index.json.ts`](https://github.com/gauravagarwalgarg/blog/blob/main/src/pages/search-index.json.ts)

**How it works**:
1. A JSON endpoint generates a search index at build time
2. The Search component lazy-loads the index on first focus
3. Client-side fuzzy matching (no server needed)
4. Keyboard shortcut: `⌘K` / `Ctrl+K`

**Why not Pagefind?**:
- Pagefind is better for 100+ posts (generates a WASM-based index)
- For < 50 posts, a simple JSON index + client-side filter is lighter
- Can upgrade to Pagefind later without changing the UI

---

## 10. Table of Contents (Auto-Generated)

**What**: Automatically extracts headings from blog posts and renders a navigable ToC.

**Where implemented**:
- Component: [`src/components/TableOfContents.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/TableOfContents.astro)
- Used in: [`src/layouts/BlogPost.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/layouts/BlogPost.astro)

**How it works**:
1. Astro's `render()` function returns `headings` array from Markdown
2. ToC component filters to h2/h3 depth
3. IntersectionObserver highlights the active section on scroll
4. Only shown for posts with 3+ headings

---

## 11. Related Posts (Tag/Category Scoring)

**What**: Shows relevant posts at the bottom of each article.

**Where implemented**: [`src/components/RelatedPosts.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/components/RelatedPosts.astro)

**Scoring algorithm**:
- Category match: +2 points
- Each overlapping tag: +1 point
- Shows top 3 by score
- Excludes current post

**Why this matters**:
- Increases time on site
- Helps readers discover related content
- Fully static computed at build time, no client JS

## 12. Interactive Architecture Diagrams (Mermaid.js)

**What**: Native, client-side rendering of Mermaid.js diagrams inside blog posts.

**Where implemented**:
- Integration: [`src/layouts/BlogPost.astro`](https://github.com/gauravagarwalgarg/blog/blob/main/src/layouts/BlogPost.astro)
- Example usage: Inside any Markdown post using the `mermaid` code block.

**How it works**:
1. The post contains a standard ```mermaid code block.
2. The `BlogPost.astro` layout detects if the post contains Mermaid syntax.
3. If true, it dynamically loads the Mermaid.js CDN via a `<script type="module">`.
4. A client-side script initializes Mermaid with the currently active theme (light or dark) and calls `mermaid.run()` to render the SVGs in place.
5. HTML entities in the code block are sanitized to ensure Mermaid parses the diagram correctly.

**Why this matters**:
- Visualizing complex system architectures natively without image exports.
- Zero server-side rendering overhead for diagrams.
- Diagrams adapt to dark/light mode seamlessly.
- Ships the Mermaid library *only* when a post actually needs it.

---

## 13. Blog Reviewer & Editorial Audit Skill

**What**: An autonomous editorial audit framework and static markdown linter that reviews blog posts for technical accuracy, code syntax integrity, anti-AI-slop voice adherence, and calibrated quantitative ratings.

**Where implemented**:
- Skill definition: [`.agents/skills/blog-reviewer/SKILL.md`](https://github.com/gauravagarwalgarg/blog/blob/main/.agents/skills/blog-reviewer/SKILL.md)
- Batch audit script: [`scripts/audit_blogs.ps1`](https://github.com/gauravagarwalgarg/blog/blob/main/scripts/audit_blogs.ps1) and [`brain/skills/audit_blogs.py`](https://github.com/gauravagarwalgarg/blog/blob/main/brain/skills/audit_blogs.py)
- Review memory bank & audit history: [`brain/review_log.md`](https://github.com/gauravagarwalgarg/blog/blob/main/brain/review_log.md) and [`brain/memory-bank.md`](https://github.com/gauravagarwalgarg/blog/blob/main/brain/memory-bank.md)

**How it works**:
1. **Phase 1: Context & Meta-Extraction**: Reads full post to establish topic niche, audience level, writing style, and primary value proposition.
2. **Phase 2: Comprehensive Review Dimensions**: Analyzes 5 dimensions: Markdown & syntax integrity, technical accuracy & code quality, voice/cadence/anti-AI slop, grammar/punctuation, and SEO/engagement.
3. **Phase 3: Scorecard & Rating Matrix**: Outputs a calibrated 1-10 scorecard with evaluation notes and a weighted composite overall rating.
4. **Phase 4: Actionable Corrections & Diff**: Produces lean, surgical Before/After diffs that preserve the author's voice without generic AI restructuring.
5. **Memory Bank Sync**: Logs audit scores to `brain/review_log.md` and updates `brain/memory-bank.md`.

**Why this matters**:
- Maintains consistent, high-standard technical prose across a multi-year publishing archive.
- Prevents build-breaking syntax issues (such as untagged code blocks or broken fences).
- Enforces authentic human engineer voice against AI cliché infiltration.

---

*Cross-references: [Architecture](./architecture.md) · [Future Plans](../future/roadmap.md) · [Getting Started](../getting-started.md)*
