const { DOMParser, XMLSerializer } = require("@xmldom/xmldom");

// Inline SVG sprites are parsed as HTML. Keep the original RDF (including
// attribution and licensing) as inert text instead of creating HTML elements.
module.exports = function prepareSprite(source) {
    if (!source.includes("<metadata") && !source.includes("<sodipodi:namedview")) {
        return source;
    }
    const doc = new DOMParser().parseFromString(source, "image/svg+xml");
    const serialize = new XMLSerializer();
    for (const view of Array.from(doc.getElementsByTagNameNS("http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd", "namedview"))) {
        view.parentNode.removeChild(view);
    }
    for (const metadata of Array.from(doc.getElementsByTagNameNS("http://www.w3.org/2000/svg", "metadata"))) {
        metadata.textContent = Array.from(metadata.childNodes, (child) => serialize.serializeToString(child)).join("");
    }
    return serialize.serializeToString(doc);
};
