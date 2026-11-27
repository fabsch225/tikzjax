import { dvi2html } from '@fabsch225/dvi2html';
import { expose } from 'threads/worker';
import pako from 'pako';
import { Buffer } from 'buffer';
import { Writable } from 'stream-browserify';
import * as library from './library';
let texFilesBase64;
if (!__IS_DEV__) {
    texFilesBase64 = require('../texFilesBase64').texFilesBase64;
}

let coredump;
let code;
let urlRoot;

const loadDecompress = async (file) => {
    if (__IS_DEV__) {
        const response = await fetch(`${urlRoot}/${file}`);
        if (response.ok) {
            const reader = response.body.getReader();
            const inflate = new pako.Inflate();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                inflate.push(value);
            }
            reader.releaseLock();
            if (inflate.err) throw new Error(inflate.err);

            return inflate.result;
        } else {
            throw new Error(`Unable to load ${file}. File not available.`);
        }
    } else {
        if (!texFilesBase64[file]) {
            throw new Error(`Unable to load ${file}. File not available.`);
        }
        const prefix = "data:application/gzip;base64,";
        const gzippedString = texFilesBase64[file];
        const gzippedBuffer = Buffer.from(gzippedString.substring(prefix.length), 'base64');
        try {
            const unzippedBuffer = pako.ungzip(gzippedBuffer);
            return unzippedBuffer;

        } catch (e) {
            throw new Error(`Unable to load ${file}.  File corrupted.`);
        }
    }
};

const preprocessInput = (tikzSource) => {
    // Remove non-breaking space characters, otherwise we get errors
    const remove = "&nbsp;";
    tikzSource = tikzSource.replaceAll(remove, "");

    let lines = tikzSource.split("\n");

    // Trim whitespace that is inserted when pasting in code, otherwise TikZJax complains
    lines = lines.map(line => line.trim());

    // Remove empty lines
    lines = lines.filter(line => line);

    return lines.join("\n");
};

const processTeX = async (input, dataset) => {
    if (dataset.showConsole) library.setShowConsole();

    library.writeFileSync('input.tex', Buffer.from(input));

    // Set up the tex web assembly.
    const memory = new WebAssembly.Memory({ initial: library.pages, maximum: library.pages });

    const buffer = new Uint8Array(memory.buffer, 0, library.pages * 65536);
    buffer.set(coredump.slice(0));

    library.setMemory(memory.buffer);
    library.setInput('input.tex\n\\end\n');
    library.setFileLoader(loadDecompress);

    const wasm = await WebAssembly.instantiate(code, { library, env: { memory } });

    let dvi;
    try {
        // Execute the tex web assembly.
        await library.executeAsync(wasm.instance.exports);

        // Extract the generated dvi file.
        dvi = library.readFileSync('input.dvi').buffer;
    } catch {
        throw new Error('TeX compilation failed (no output was produced). Enable showConsole to see the TeX log.');
    } finally {
        // Clean up the library for the next run.
        library.deleteEverything();
    }

    // Use dvi2html to convert the dvi to svg.
    let html = '';
    const page = new Writable({
        write(chunk, _encoding, callback) {
            html = html + chunk.toString();
            callback();
        }
    });

    async function* streamBuffer() {
        yield Buffer.from(dvi);
        return;
    }

    await dvi2html(streamBuffer(), page);

    return html;
};

expose({
    async load(_urlRoot) {
        urlRoot = _urlRoot;
        code = await loadDecompress('tex.wasm.gz');
        coredump = new Uint8Array(await loadDecompress('core.dump.gz'), 0, library.pages * 65536);
    },
    async texify(input, dataset) {
        // Preprocess input
        input = preprocessInput(input);
        
        // Set up the tex input file.
        const texPackages = dataset.texPackages ? JSON.parse(dataset.texPackages) : {};

        input =
            Object.entries(texPackages).reduce((usePackageString, thisPackage) => {
                usePackageString +=
                    '\\usepackage' + (thisPackage[1] ? `[${thisPackage[1]}]` : '') + `{${thisPackage[0]}}`;
                return usePackageString;
            }, '') +
            (dataset.tikzLibraries ? `\\usetikzlibrary{${dataset.tikzLibraries}}` : '') +
            (dataset.addToPreamble || '') +
            `\\begin{document}\n${input}\n\\end{document}\n`;

        return await processTeX(input, dataset);
    },
    async texify_legacy(input, dataset) {
        // Preprocess input
        input = preprocessInput(input);
        
        return await processTeX(input, dataset);
    }
});
