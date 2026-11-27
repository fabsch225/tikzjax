/**
 * Importing this module (or loading dist/tikzjax.js with a <script> tag) starts TikZJax: every
 * <script type="text/tikz"> on the page is replaced by an SVG, and `window.TikzJax` is set.
 */

export interface TikzJaxRenderOptions {
	/** e.g. `{ "tikz-cd": "" }`, `["tikz-cd"]`, or a JSON string. */
	texPackages?: Record<string, string> | string[] | string;
	/** e.g. `["arrows.meta", "calc"]` or `"arrows.meta,calc"`. */
	tikzLibraries?: string[] | string;
	addToPreamble?: string;
	ariaLabel?: string;
	/** Make black/white follow the theme (dark mode). Defaults to the global config (true). */
	themeColors?: boolean;
	disableCache?: boolean;
	showConsole?: boolean;
	/** Treat the source as a whole LaTeX document, like `type="text/tikz-legacy"`. */
	legacy?: boolean;
}

export interface TikzJaxConfig {
	themeColors?: boolean;
}

export interface TikzJaxApi {
	/** Compile TikZ source to an SVG string. */
	render(source: string, options?: TikzJaxRenderOptions): Promise<string>;
	/** Resolves once the TeX engine is loaded. */
	ready: Promise<void>;
	clearCache(): Promise<void>;
	/** Rewrite black/white in an existing svg element to theme colors. */
	applyThemeColors(svg: SVGElement): SVGElement;
	configure(config: TikzJaxConfig): TikzJaxConfig;
	readonly config: TikzJaxConfig;
}

declare global {
	interface Window {
		TikzJax?: TikzJaxApi;
		TikzJaxConfig?: TikzJaxConfig;
	}
}

export {};
