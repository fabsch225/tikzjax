# TikZJax

TikZJax converts `<script>` tags (containing TikZ code) into SVGs.

See a live demo at [tikzjax.com](http://tikzjax.com/).

Note that the demo above is not the same as what you will get from what this branch of my fork. However, it does show
the general concept.

Thanks to Jim Fowler for doing all of the hard work. See [kisonecat/tikzjax](https://github.com/kisonecat/tikzjax),
[kisonecat/web2js](https://github.com/kisonecat/web2js), and [kisonecat/dvi2html](https://github.com/kisonecat/dvi2html)
for his original work.

Also see [jhoobergs/web2js](https://github.com/jhoobergs/web2js) for additional changes that were made by Jesse Hoobergs
that were used in this work.

## Example

In the `<head>` of your HTML, include

```html
<link rel="stylesheet" href="http[s]://<path to dist contents>/fonts.css">
<script src="http[s]://<path to dist contents>/tikzjax.js"></script>
```

(See [Deployment](#deployment) below.)

Then in the `<body>`, include TikZ code such as

```html
<script type="text/tikz">
 \begin{tikzpicture}
 \draw (0,0) circle (1in);
 \end{tikzpicture}
</script>
```

The TikZ code will be compiled into an SVG image, and the `<script>` element will be replaced with the generated SVG
image.

## How does this work?

Using the main branch of [drgrice1/web2js](https://github.com/drgrice1/web2js) the Pascal source of `TeX` is compiled to
WebAssembly, and the `LaTeX` format is loaded (without all the hyphenation data). Then

```tex
\documentclass[margin=0pt]{standalone}
\def\pgfsysdriver{pgfsys-ximera.def}
\usepackage[svgnames]{xcolor}
\usepackage{tikz}
```

is executed. Then the core is dumped and compressed. The WebAssembly and core are loaded in the browser and executed. An
SVG driver for PGF along with the [drgrice1/dvi2thml](https://github.com/drgrice1/dvi2html) library are then utilized to
convert the DVI output into to an SVG image.

All of this happens in the browser.

Note that TeX will only be run the first time that a "text/tikz" script tag appears in a page. After that run of TeX,
the SVG image will be cached, and the next time the same "text/tikz" script appears the cached SVG image will be loaded.
If the text content of the script tag or any of the `data` attributes (described below) are changed, then TeX will be
run again to update the image.

## Options

There are several data attributes that can be set for a "text/tikz" `<script>` tag that affect the generation of the
resulting SVG image, or change the way the TikzJax javascript behaves.

The values of the `data-width` and `data-height` attributes set on the `<script>` tag will be used for the width and
height of a loader image. This is an svg image that is displayed while TeX is being run to generate the svg image, and
contains a spinner to indicate to the user that work is being done. These dimensions are in points.

Use `data-tex-packages` to load and use TeX packages. The value of this attribute must be a string that will parse to a
valid javascript object via the javascript JSON.parse method. The keys of the object should be the TeX package names,
and the value of each key should be the package options to set. For example:

```html
<script type="text/tikz" data-tex-packages='{ "array": "", "pgfplots": "", "custom-package": "option=special" }'>
```

will add

```tex
\usepackage{array}
\usepackage{pgfplots}
\usepackage[option=special]{custom-package}
```

to the preamble of the TeX input. Note that TeX packages must be loaded in this way. This will ensure that the needed
TeX system files are made available to the TeX WebAssembly for successful compilation. Note that the TeX packages that
are available at this time are `amsbsy`, `amsfonts`, `amsgen`, `amsmath`, `amsopn`, `amssymb`, `amstext`, `array`,
`etoolbox`, `hf-tikz`, `pgfplots`, `tikz-3dplot`, `tikz-cd`, and `xparse`. Additional packages can be made available by
adding the gzipped TeX files used by the package to the `tex_files` directory.

Use `data-tikz-libraries` to load and use TikZ libraries. For example:

```html
<script type="text/tikz" data-tikz-libraries="arrows.meta,calc">
```

will result in

```tex
\usetikzlibrary{arrows.meta,calc}
```

being added to the preamble of the TeX input. As with TeX packages, TikZ libraries must be loaded in this way to ensure
that the needed TeX system files are made available to the TeX WebAssembly for successful compilation. Note that all
known TikZ libraries are available (with the exception of some that don't make sense in this context, like the external
library).

Use `data-add-to-preamble="..."` to add to the TeX preamble.

An SVG title can be added for screen reader users by setting `data-aria-label`.

The `data-disable-cache` attribute can be set to `true` to disable caching of an image in the indexed database.

Use `data-show-console="true"` to enable the output of TeX in the console. By default, console output is disabled and
nothing is shown in the browser console. If this data attribute is set, then you will see

```text
This is e-TeX, Version 3.14159265-2.6 (preloaded format=latex 1776.7.4)
**entering extended mode
(input.tex
LaTeX2e <2020-02-02> patch level 2
...
Transcript written on input.log.
```

output to the console. This is useful when testing your TikZ code to ensure that it compiles successfully, but should be
left disabled for production.

## Dark Mode

By default, TikZJax makes diagrams follow the page's colors, the same way the Obsidian plugin does:

- black (lines, arrows, text, and anything without an explicit color) becomes `var(--tikzjax-foreground, currentColor)`,
  so it uses the surrounding text color;
- white (e.g. `fill=white` label backgrounds) becomes `var(--tikzjax-background, Canvas)`.

Other colors (`red`, `blue!60`, ...) are kept. Since only CSS variables are used, switching themes takes effect
immediately and does not require re-running TeX. The cache always stores the original SVG.

Set the colors per theme with the two CSS variables:

```css
body.dark {
    color: #dcddde;
    background: #1e1e1e;
    --tikzjax-background: #1e1e1e; /* so white label backgrounds match the page */
}
```

To keep the original black and white colors for one image, add `data-theme-colors="false"` to its `<script>` tag. To turn
the feature off for the whole page, use `<script src=".../tikzjax.js" data-theme-colors="false"></script>`, set
`window.TikzJaxConfig = { themeColors: false }` before loading the script, or call
`TikzJax.configure({ themeColors: false })`.

## CSS Classes

For your convenience, some css classes are provided that will apply common styles to the svg image. To use these classes
place the "text/tikz" script tags inside an html element with one of the following classes.

Generated images carry the class `tikzjax-theme-colors` unless dark mode colors are turned off for them.

If you add the css class `tikzjax-container` to the containing element, then `overflow:visible` will be added to the
style of the generated `<svg>` image.

If you add the css class `tikzjax-scaled-container` to the containing element, then `overflow:visible`, `width:100%`,
and `height:100%` will be added to the style of the generated `<svg>` image.

## Other JavaScript Interactions

Note that once tikzjax completes the generation of an SVG image, the generated `<svg>` image will emit the
`tikzjax-load-finished` event. You can use this event to do something with the generated SVG image in javascript.

For example:

```javascript
document.addEventListener('tikzjax-load-finished', function(e) {
    var svg = e.srcElement;
    ...
});
```

## JavaScript API

Loading `tikzjax.js` sets `window.TikzJax`:

```javascript
await TikzJax.ready; // the TeX engine has loaded

const svg = await TikzJax.render(String.raw`\begin{tikzcd} A \arrow[r] & B \end{tikzcd}`, {
    texPackages: ['tikz-cd'], // or { "tikz-cd": "" }
    tikzLibraries: ['arrows.meta'],
    addToPreamble: '',
    ariaLabel: 'A maps to B',
    themeColors: true,
    disableCache: false,
    showConsole: false,
    legacy: false // true: the source is a whole LaTeX document
});
element.innerHTML = svg;

await TikzJax.clearCache(); // remove all cached images
```

TeX runs one at a time, so concurrent `render` calls are queued.

## npm

TikZJax is published to GitHub Packages as `@fabsch225/tikzjax`. For React, use
[`@fabsch225/tikzjax-react`](https://github.com/fabsch225/tikzjax-dev/tree/main/tikzjax-react). Add this to the `.npmrc`
of your project (GitHub Packages needs a token with `read:packages`, even for public packages):

```ini
@fabsch225:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```sh
npm install @fabsch225/tikzjax
```

```javascript
import '@fabsch225/tikzjax/fonts.css';
import '@fabsch225/tikzjax'; // processes <script type="text/tikz"> tags and sets window.TikzJax
```

## Building

First clone this GitHub repository [https://github.com/drgrice1/tikzjax](https://github.com/drgrice1/tikzjax).

Then clone my fork of web2js [https://github.com/drgrice1/web2js](https://github.com/drgrice1/web2js). Follow the
directions in the README for a "quick path to generate the tex.wasm and core.dump files". Then copy the generated
core.dump and tex.wasm files to the tikzjax directory, and gzip them.

Finally run

```sh
npm install
npm run build
```

in the tikzjax directory to build the tikzjax distribution. Note that in order for this full build to be successful you
must have a TeX distribution installed with the necessary TeX and TikZ files available and locatable by `kpsewhich`.

## Deployment

The `dist` directory that is generated by the build process above will contain everything needed. Copy the contents to
your server for deployment. To use it in a webpage add

```html
<link rel="stylesheet" type="text/css" href="http[s]://<path to dist contents>/fonts.css">
<script src="http[s]://<path to dist contents>/tikzjax.js"></script>
```

to the html page. Of course use `http:` or `https:` instead of `http[s]:` (or remove that entirely for a protocol
agnostic approach) and adjust `<path to dist contents>` as needed.
