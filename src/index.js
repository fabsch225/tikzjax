import { Worker, spawn, Thread } from 'threads';
import { openDB } from 'idb';

let workerCode;
if (!__IS_DEV__) {
    workerCode = require('./../dist/run-tex-output.js');
}

// document.currentScript polyfill
if (document.currentScript === undefined) {
    const scripts = document.getElementsByTagName('script');
    document.currentScript = scripts[scripts.length - 1];
}

// Captured at load time, since document.currentScript is only set while the script is executing.
const loadingScript = document.currentScript;

// Determine where this script was loaded from. This is used to find the files to load.
const getUrlRoot = () => {
    if (__IS_DEV__) {
        const url = new URL(loadingScript.src);
        return url.href.replace(/\/tikzjax\.js(?:\?.*)?$/, '');
    } else {
        return '';
    }
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Configuration                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

// Global defaults. They can be set before the script loads via `window.TikzJaxConfig = {...}`, via data attributes on
// the tikzjax <script> tag (e.g. `data-theme-colors="false"`), or later via `TikzJax.configure({...})`.
const config = {
    // Replace black/white in the generated SVG with theme-aware colors (like the Obsidian plugin does), so that
    // diagrams are readable in dark mode. Black becomes `var(--tikzjax-foreground, currentColor)` and white becomes
    // `var(--tikzjax-background, Canvas)`.
    themeColors: true
};

const parseBool = (value) => !(value === false || value === 'false' || value === '0' || value === 'no');

if (window.TikzJaxConfig && typeof window.TikzJaxConfig === 'object') Object.assign(config, window.TikzJaxConfig);
if (loadingScript && loadingScript.dataset && loadingScript.dataset.themeColors !== undefined) {
    config.themeColors = parseBool(loadingScript.dataset.themeColors);
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Theme colors (dark mode)                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

const FOREGROUND = 'var(--tikzjax-foreground, currentColor)';
const BACKGROUND = 'var(--tikzjax-background, Canvas)';
const BLACK = /^\s*(black|#000|#000000|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))\s*$/i;
const WHITE = /^\s*(white|#fff|#ffffff|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))\s*$/i;
const COLOR_PROPERTIES = ['fill', 'stroke', 'color', 'stop-color', 'flood-color', 'lighting-color'];

const themeColor = (value) => {
    if (!value) return null;
    if (BLACK.test(value)) return FOREGROUND;
    if (WHITE.test(value)) return BACKGROUND;
    return null;
};

// Rewrites pure black and pure white in an svg element to CSS variables, so the image follows the page's text and
// background color. Inline styles are used (rather than presentation attributes) since var() is reliably supported
// there in all browsers.
const applyThemeColors = (svg) => {
    for (const el of [svg, ...svg.querySelectorAll('*')]) {
        for (const prop of COLOR_PROPERTIES) {
            const fromAttr = themeColor(el.getAttribute(prop));
            if (fromAttr) {
                el.removeAttribute(prop);
                el.style.setProperty(prop, fromAttr);
            }
            const fromStyle = el.style && themeColor(el.style.getPropertyValue(prop));
            if (fromStyle) el.style.setProperty(prop, fromStyle);
        }
    }

    // SVG's initial fill is black, so shapes and glyphs without a fill would otherwise stay black.
    if (!svg.getAttribute('fill') && !svg.style.getPropertyValue('fill')) svg.style.setProperty('fill', FOREGROUND);
    svg.classList.add('tikzjax-theme-colors');
    return svg;
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Cache                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

const dbPromise = openDB('TikzJax', 2, {
    upgrade(db) {
        db.createObjectStore('svgImages');
    }
});
const getItem = async (key) => {
    try {
        return await (await dbPromise).get('svgImages', key);
    } catch {
        return undefined;
    }
};
const setItem = async (key, val) => (await dbPromise).put('svgImages', val, key);
const clearCache = async () => (await dbPromise).clear('svgImages');

const createHash = async (string) => {
    return Array.from(new Uint8Array(await window.crypto.subtle.digest('SHA-1', new TextEncoder().encode(string))))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Rendering                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

let observer = null;
let texWorker;

// The TeX worker keeps global state, so only one TeX run may happen at a time.
let texLock = Promise.resolve();
const runExclusive = (fn) => {
    const result = texLock.then(fn);
    texLock = result.catch(() => {});
    return result;
};

const toSvgElement = (html) => {
    const fragment = document.createRange().createContextualFragment(html);
    return fragment.querySelector('svg') || fragment.firstElementChild;
};

const isEnabled = (value, fallback) => (value === undefined ? fallback : parseBool(value));

// Turns a raw (cached or freshly generated) svg string into the svg element that is inserted into the page.
const finalizeSvg = (rawSvg, dataset) => {
    const svg = toSvgElement(rawSvg);
    if (isEnabled(dataset.themeColors, config.themeColors)) applyThemeColors(svg);
    return svg;
};

const hashSource = (source, dataset, legacy) =>
    createHash(JSON.stringify(Object.assign({}, dataset, { themeColors: undefined })) + (legacy ? '\0legacy' : '') + source);

// Produces the raw svg string for TikZ source. Results are cached in IndexedDB unless disableCache is set.
const renderRaw = async (source, dataset, legacy, sourceHash) => {
    const cacheEnabled = !isEnabled(dataset.disableCache, false);

    if (cacheEnabled) {
        const savedSVG = await getItem(sourceHash);
        if (savedSVG) return savedSVG;
    }

    const worker = await texWorker;

    let html = await runExclusive(async () => {
        // Check the cache again in case an identical image was rendered while waiting.
        if (cacheEnabled) {
            const savedSVG = await getItem(sourceHash);
            if (savedSVG) return { cached: savedSVG };
        }
        const workerDataset = Object.assign({}, dataset);
        delete workerDataset.themeColors;
        return legacy ? await worker.texify_legacy(source, workerDataset) : await worker.texify(source, workerDataset);
    });
    if (typeof html === 'object' && html.cached) return html.cached;
    if (!html) throw new Error('TeX did not produce any output. Enable showConsole to see the TeX log.');

    const ids = html.match(/\bid="pgf[^"]*"/g);
    if (ids) {
        // Sort the ids from longest to shortest.
        ids.sort((a, b) => b.length - a.length);
        for (const id of ids) {
            const pgfIdString = id.replace(/id="pgf(.*)"/, '$1');
            html = html.replaceAll('pgf' + pgfIdString, `pgf${sourceHash}${pgfIdString}`);
        }
    }

    // Patch: Fixes symbols stored in the SOFT HYPHEN character (e.g. \Omega, \otimes) not being rendered
    // Replaces soft hyphens with ¬
    html = html.replaceAll('&#173;', '&#172;');

    const svg = toSvgElement(html);
    svg.setAttribute('role', 'img');
    if (dataset.ariaLabel) {
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = dataset.ariaLabel;
        svg.prepend(title);
    }
    const raw = svg.outerHTML;

    if (cacheEnabled) {
        try {
            await setItem(sourceHash, raw);
        } catch (err) {
            console.log(err);
        }
    }
    return raw;
};

// Option names used by the programmatic API, mapped to the dataset keys used by <script> tags.
const optionsToDataset = (options = {}) => {
    const dataset = {};
    const set = (key, value) => {
        if (value !== undefined && value !== null) dataset[key] = String(value);
    };
    const texPackages = options.texPackages;
    if (texPackages !== undefined) {
        set(
            'texPackages',
            typeof texPackages === 'string'
                ? texPackages
                : JSON.stringify(
                      Array.isArray(texPackages) ? Object.fromEntries(texPackages.map((p) => [p, ''])) : texPackages
                  )
        );
    }
    const libs = options.tikzLibraries;
    set('tikzLibraries', Array.isArray(libs) ? libs.join(',') : libs);
    set('addToPreamble', options.addToPreamble ?? options.preamble);
    set('ariaLabel', options.ariaLabel);
    if (options.showConsole) set('showConsole', 'true');
    if (options.disableCache) set('disableCache', 'true');
    if (options.themeColors !== undefined) set('themeColors', options.themeColors ? 'true' : 'false');
    return dataset;
};

/**
 * Render TikZ source to an SVG string.
 *
 * @param {string} source TikZ code, e.g. `\begin{tikzpicture} ... \end{tikzpicture}`.
 * @param {object} [options]
 * @param {Record<string,string>|string[]|string} [options.texPackages] e.g. `{ "tikz-cd": "" }` or `["tikz-cd"]`.
 * @param {string[]|string} [options.tikzLibraries] e.g. `["arrows.meta", "calc"]`.
 * @param {string} [options.addToPreamble] Extra TeX added to the preamble.
 * @param {string} [options.ariaLabel] Title for screen readers.
 * @param {boolean} [options.themeColors] Make black/white follow the theme (defaults to the global config).
 * @param {boolean} [options.disableCache]
 * @param {boolean} [options.showConsole]
 * @param {boolean} [options.legacy] Treat the source as a full document (like `type="text/tikz-legacy"`).
 * @returns {Promise<string>}
 */
const render = async (source, options = {}) => {
    const dataset = optionsToDataset(options);
    const legacy = !!options.legacy;
    const sourceHash = await hashSource(source, dataset, legacy);
    const raw = await renderRaw(source, dataset, legacy, sourceHash);
    return finalizeSvg(raw, dataset).outerHTML;
};

const loaderSvg = (width, height) =>
    '<svg version="1.1" class="tikzjax-loader" ' +
    'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
    `width="${width}pt" height="${height}pt" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" rx="5pt" ry="5pt" ` +
    'style="fill: var(--tikzjax-foreground, currentColor)" fill-opacity="0.1"/>' +
    `<circle cx="${width / 2}" cy="${height / 2}" r="15" ` +
    'style="stroke: var(--tikzjax-foreground, currentColor)" stroke-opacity="0.2" ' +
    'fill="none" stroke-width="3"/>' +
    `<circle cx="${width / 2}" cy="${height / 2}" r="15" stroke="#3498db" ` +
    'fill="none" stroke-width="3" stroke-linecap="round">' +
    '<animate attributeName="stroke-dasharray" begin="0s" dur="2s" ' +
    'values="56.5 37.7;1 93.2;56.5 37.7" keyTimes="0;0.5;1" repeatCount="indefinite">' +
    '</animate>' +
    '<animate attributeName="stroke-dashoffset" begin="0s" dur="2s" ' +
    'from="0" to="188.5" repeatCount="indefinite"></animate></circle>' +
    '</svg>';

const processTikzScript = async (elt) => {
    const dataset = Object.assign({}, elt.dataset);
    const legacy = elt.type === 'text/tikz-legacy';
    const source = elt.childNodes[0] ? elt.childNodes[0].nodeValue : '';
    const sourceHash = await hashSource(source, dataset, legacy);

    // Show a spinning loader while TeX is running, unless the image is already cached.
    let placeholder = elt;
    const cacheEnabled = !isEnabled(dataset.disableCache, false);
    if (!cacheEnabled || !(await getItem(sourceHash))) {
        const width = parseFloat(dataset.width) || 75;
        const height = parseFloat(dataset.height) || 75;
        placeholder = toSvgElement(loaderSvg(width, height));
        elt.replaceWith(placeholder);
    }

    let svg;
    try {
        svg = finalizeSvg(await renderRaw(source, dataset, legacy, sourceHash), dataset);
    } catch (err) {
        console.log(err);
        // Show the browser's image not found icon.
        const img = document.createElement('img');
        img.src = '//invalid.site/img-not-found.png';
        img.alt = 'TikZ rendering failed';
        placeholder.replaceWith(img);
        return;
    }

    placeholder.replaceWith(svg);

    // Emit a bubbling event that the svg image generation is complete.
    svg.dispatchEvent(new Event('tikzjax-load-finished', { bubbles: true }));
};

const isTikzScript = (e) => {
    const type = e.getAttribute('type');
    return type === 'text/tikz' || type === 'text/tikz-legacy';
};

const processTikzScripts = (scripts) => Promise.all(scripts.map((elt) => processTikzScript(elt)));

function getWorkerFromString(code) {
    const blob = new Blob([code], { type: 'application/javascript' });
    return new Worker(URL.createObjectURL(blob));
}

const initializeWorker = async () => {
    const urlRoot = getUrlRoot();

    // Set up the worker thread.
    let tex;
    if (!__IS_DEV__) {
        tex = await spawn(getWorkerFromString(workerCode));
    } else {
        tex = await spawn(new Worker(`${urlRoot}/run-tex.js`));
    }
    Thread.events(tex).subscribe((e) => {
        if (e.type == 'message' && typeof e.data === 'string') console.log(e.data);
    });

    // Load the assembly and core dump.
    try {
        await tex.load(urlRoot);
    } catch (err) {
        console.log(err);
    }

    return tex;
};

const initialize = async () => {
    // Process any text/tikz scripts that are on the page initially.
    processTikzScripts(Array.prototype.slice.call(document.getElementsByTagName('script')).filter(isTikzScript));

    // If a text/tikz script is added to the page later, then process those.
    observer = new MutationObserver((mutationsList) => {
        const newTikzScripts = [];
        for (const mutation of mutationsList) {
            for (const node of mutation.addedNodes) {
                if (node.tagName && node.tagName.toLowerCase() == 'script' && isTikzScript(node))
                    newTikzScripts.push(node);
                else if (node.getElementsByTagName)
                    newTikzScripts.push.apply(
                        newTikzScripts,
                        Array.prototype.slice.call(node.getElementsByTagName('script')).filter(isTikzScript)
                    );
            }
        }
        processTikzScripts(newTikzScripts);
    });
    observer.observe(document.body, { childList: true, subtree: true });
};

const shutdown = async () => {
    if (observer) observer.disconnect();
    await Thread.terminate(await texWorker);
};

if (!window.TikzJax || !window.TikzJax.render) {
    texWorker = initializeWorker();
    const ready = texWorker.then(() => undefined);

    window.TikzJax = {
        render,
        ready,
        clearCache,
        applyThemeColors,
        configure: (options = {}) => Object.assign(config, options),
        get config() {
            return Object.assign({}, config);
        }
    };

    if (document.readyState == 'complete') initialize();
    else window.addEventListener('load', initialize);

    // Stop the mutation observer and close the thread when the window is closed.
    window.addEventListener('unload', shutdown);
}
