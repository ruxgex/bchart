# Bchart site

**Intent.** A public page that says what Bchart is, shows it against ECharts, and documents how to use it.

**Goals.** Landing with a live race against ECharts and comparison tables; docs; examples with editable options.
**Non-goals.** Copying the ECharts option reference, search, versioned docs, publishing to npm.
**Anti-goals.** Claims the repository cannot back up. Show where ECharts wins (bundle size, hover over many separate elements).

**Constraints.** No new dependencies. Figures come from README.md / bench. Static files, served from a sub-path on GitHub Pages.

**Approaches.**
1. Plain HTML, CSS and TypeScript in `site/`, built with esbuild. Full control of the demos. **Picked.**
2. VitePress or Astro. Better for large docs, but a framework for three pages.

**Publishing.** Repository public, GitHub Pages deployed by a GitHub Actions workflow on pushes to `main`.

**Left to the builder.** Visual design, race cases, choice of examples.
