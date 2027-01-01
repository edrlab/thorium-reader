import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";

export type SelectionPublication = "spread" | "pageList" | "fixedLabels" | "ruby" | "bilingual" | "columns" | "rtlColumns" | "image" | "rtl" | "vertical" | "overlay" | "audiobook" | "divina" | "panels" | "pdf";

const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
);

function silence() {
    // Eight seconds of mono PCM, long enough to exercise commands during playback.
    const samples = 8000 * 8;
    const wav = Buffer.alloc(44 + samples, 128);
    wav.write("RIFF");
    wav.writeUInt32LE(36 + samples, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(samples, 40);
    return wav;
}

export async function writeSelectionPublication(file: string, kind: SelectionPublication) {
    if (kind === "pdf") {
        const pages = ["Alpha", "Bravo", "Charlie"];
        const objects = [
            "<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R /Dests << /End [7 0 R /Fit] >> >>",
            `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + 2 * i} 0 R`).join(" ")}] >>`,
        ];
        for (const title of pages) {
            const stream = `BT /F1 16 Tf 20 360 Td (${title}) Tj ET`;
            objects.push(
                `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 420] /Contents ${objects.length + 2} 0 R ` +
                    "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>",
                `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
            );
        }
        // Exercise both explicit page references and named destinations in a nested outline.
        objects.push(
            "<< /Type /Outlines /First 10 0 R /Last 12 0 R /Count 3 >>",
            "<< /Title (Opening) /Parent 9 0 R /Dest [3 0 R /Fit] /Next 12 0 R /First 11 0 R /Last 11 0 R /Count 1 >>",
            "<< /Title (Middle) /Parent 10 0 R /Dest [5 0 R /Fit] >>",
            "<< /Title (Closing) /Parent 9 0 R /Dest /End /Prev 10 0 R >>",
        );
        let pdf = "%PDF-1.4\n";
        let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        objects.forEach((object, i) => {
            xref += `${String(pdf.length).padStart(10, "0")} 00000 n \n`;
            pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
        });
        return writeFile(file, pdf + xref + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`);
    }

    const zip = new ZipFile();
    if (kind === "divina" || kind === "panels" || kind === "audiobook") {
        const audio = kind === "audiobook";
        const panels = kind === "panels";
        const readingOrder = audio ? [{ href: "track.wav", type: "audio/wav", duration: 8 }] :
            Array.from({ length: panels ? 4 : 1 }, (_, index) => ({
                href: index ? `panel${index}.png` : "panel.png", type: "image/png", width: 1, height: 1,
            }));
        for (const { href } of readingOrder) zip.addBuffer(audio ? silence() : image, href);
        zip.addBuffer(Buffer.from(JSON.stringify({
            "@context": "https://readium.org/webpub-manifest/context.jsonld",
            metadata: {
                "@type": audio ? "http://schema.org/Audiobook" : "http://schema.org/VisualNarrative",
                title: kind, language: "en", duration: audio ? 8 : undefined,
                presentation: panels ? { continuous: false, spread: "both" } : undefined,
            },
            readingOrder,
        })), "manifest.json");
    } else {
        const fixed = kind === "spread" || kind === "image" || kind === "fixedLabels";
        const labeled = kind === "pageList" || kind === "fixedLabels";
        const columns = kind === "columns" || kind === "rtlColumns";
        const rtl = kind === "rtl" || kind === "rtlColumns";
        const language = rtl ? "ar" : kind === "vertical" || kind === "ruby" ? "ja" : "en";
        const headings = kind === "ruby" ? ["朝刊", "夕刊"] :
            kind === "spread" || labeled ? ["Alpha", "Bravo", "Charlie"] : kind === "image" ? ["Front", "Back"] :
            [rtl ? "مرحبا" : kind === "vertical" ? "日本語" : columns ? "Alpha" : "Sample"];
        const overlay = kind === "overlay";
        zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        const add = (name: string, xml: string) => zip.addBuffer(Buffer.from(xml), name);
        add("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
        const pages = headings.map((title, i) => {
            const href = `page${i}.xhtml`;
            let text = kind === "image" ? "<img src=\"panel.png\" alt=\"Panel\" width=\"300\" height=\"400\"/>" :
                `<h1 id="heading">${title}</h1>`;
            if (kind === "ruby") {
                text += `<p><ruby>新聞<rp>(</rp><rt>しんぶん</rt><rp>)</rp></ruby>を読む。</p>
                    <svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[.privateStyle {fill: blue}]]></style></svg>`;
            } else if (kind === "pageList") {
                text = `<span role="doc-pagebreak" id="label" title="${i + 11}"/>` + text;
            }
            add(href, `<html xmlns="http://www.w3.org/1999/xhtml" lang="${language}" dir="${rtl ? "rtl" : "ltr"}">
                <head><title>${title}</title>${fixed ? "<meta name=\"viewport\" content=\"width=400,height=600\"/>" : ""}
                ${kind === "vertical" ? "<style>html { writing-mode: vertical-rl; }</style>" : ""}</head>
                <body>${text}${kind === "pageList" && i === 0 ? '<a href="page2.xhtml#heading">Skip to Charlie</a>' : ""}${columns ? `<p style="break-before:column">${rtl ? "عالم" : "Bravo"}</p>
                    <p style="break-before:column">${rtl ? "كتاب" : "Charlie"}</p>` : ""}</body></html>`);
            return { href, title, id: "p" + i };
        });
        const pageList = labeled ? `<nav epub:type="page-list"><ol>
            ${pages.map((p, i) => `<li><a href="${p.href}${fixed ? "" : "#label"}">${i + 11}</a></li>`).join("")}</ol></nav>` : "";
        add("nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body><nav epub:type="toc"><ol>
            ${pages.map(p => `<li><a href="${p.href}${columns || rtl || kind === "vertical" ? "#heading" : ""}">${p.title}</a></li>`).join("")}</ol></nav>${pageList}</body></html>`);
        if (kind === "image") zip.addBuffer(image, "panel.png");
        if (overlay) {
            zip.addBuffer(silence(), "track.wav");
            add("overlay.smil", `<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body>
                <par><text src="page0.xhtml#heading"/><audio src="track.wav" clipBegin="0s" clipEnd="8s"/></par></body></smil>`);
        }
        add("package.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">urn:thorium:${kind}</dc:identifier><dc:title>${kind}</dc:title>
                <dc:language>${language}</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
                ${kind === "bilingual" ? `<dc:language>fr</dc:language>
                    <dc:creator>Emily Reed</dc:creator><dc:creator>Max Blanc</dc:creator>
                    <dc:publisher>First Press</dc:publisher><dc:publisher>Éditions d'Avril</dc:publisher>
                    <dc:date>2025-03-14</dc:date>` : ""}
                ${fixed ? "<meta property=\"rendition:layout\">pre-paginated</meta>" : ""}
                ${kind === "image" ? "<meta property=\"rendition:spread\">none</meta>" : ""}
                ${overlay ? "<meta property=\"media:duration\">8s</meta><meta property=\"media:duration\" refines=\"#mo\">8s</meta>" : ""}
            </metadata>
            <manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
                ${pages.map(p => `<item id="${p.id}" href="${p.href}" media-type="application/xhtml+xml"${overlay ? " media-overlay=\"mo\"" : ""}/>`).join("")}
                ${kind === "image" ? "<item id=\"image\" href=\"panel.png\" media-type=\"image/png\"/>" : ""}
                ${overlay ? "<item id=\"mo\" href=\"overlay.smil\" media-type=\"application/smil+xml\"/><item id=\"track\" href=\"track.wav\" media-type=\"audio/wav\"/>" : ""}
            </manifest>
            <spine page-progression-direction="${rtl || kind === "vertical" ? "rtl" : "ltr"}">
                ${pages.map((p, i) => `<itemref idref="${p.id}"${kind === "spread" ? ` properties="page-spread-${i % 2 ? "right" : "left"}"` : ""}/>`).join("")}
            </spine></package>`);
    }
    const done = pipeline(zip.outputStream, createWriteStream(file));
    zip.end();
    await done;
}
