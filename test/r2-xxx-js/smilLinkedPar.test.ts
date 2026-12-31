import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect, test } from "@jest/globals";

import { MediaOverlayNode } from "@r2-shared-js/models/media-overlay";
import { Metadata } from "@r2-shared-js/models/metadata";
import { Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { convertDaisyToReadiumWebPub } from "@r2-shared-js/parser/daisy-convert-to-epub";
import { lazyLoadMediaOverlays } from "@r2-shared-js/parser/epub-daisy-common";
import { bufferToStream, streamToBufferPromise } from "@r2-utils-js/_utils/stream/BufferUtils";
import { zipLoadPromise } from "@r2-utils-js/_utils/zip/zipFactory";

// DAISY 3 (ANSI/NISO Z39.86) wraps the text and audio of a note reference in a link
const daisy3Smil = `<?xml version="1.0" encoding="utf-8"?>
<smil xmlns="http://www.w3.org/2001/SMIL20/">
  <body>
    <seq id="root">
      <par id="sid_18" class="noteref" customTest="noteref">
        <a external="false" href="mo1.smil#sfootnote-1">
          <text src="Notas.xml#id_18" />
          <audio clipBegin="0:00:32.574" clipEnd="0:00:33.815" src="part0000.mp3" />
        </a>
      </par>
      <par id="sid_19">
        <text src="Notas.xml#id_19" />
        <audio clipBegin="0:00:33.815" clipEnd="0:00:35.000" src="part0000.mp3" />
      </par>
    </seq>
  </body>
</smil>`;

// DAISY 2.02 puts the audio of a par in a nested seq
const daisy2Smil = `<?xml version="1.0" encoding="utf-8"?>
<smil>
  <body>
    <seq>
      <par id="par_1" endsync="last">
        <text src="content.html#t1" />
        <seq>
          <a href="mo1.smil#par_9"><audio src="part1.mp3" clip-begin="npt=0.000s" clip-end="npt=1.000s" /></a>
          <audio src="part1.mp3" clip-begin="npt=1.000s" clip-end="npt=2.000s" />
        </seq>
      </par>
    </seq>
  </body>
</smil>`;

const createPublication = (files: Record<string, string>) => {
    const publication = new Publication();
    publication.AddToInternal("zip", {
        entryStreamPromise: async (entry: string) => ({ stream: bufferToStream(Buffer.from(files[entry])) }),
        getEntries: async () => Object.keys(files),
        hasEntry: (entry: string) => entry in files,
    });
    const mo = new MediaOverlayNode();
    mo.SmilPathInZip = "mo1.smil";
    return { publication, mo };
};

const loadPars = async (files: Record<string, string>) => {
    const { publication, mo } = createPublication(files);
    await lazyLoadMediaOverlays(publication, mo);
    return mo.Children[0].Children.map(({ Text, Audio }) => ({ Text, Audio }));
};

test("a SMIL link inside a par keeps the text and audio it wraps", async () => {
    expect(await loadPars({ "mo1.smil": daisy3Smil })).toEqual([
        { Text: "Notas.xml#id_18", Audio: "part0000.mp3#t=32.574,33.815" },
        { Text: "Notas.xml#id_19", Audio: "part0000.mp3#t=33.815,35" },
    ]);
});

test("a DAISY 2.02 SMIL link inside the audio seq keeps the audio it wraps", async () => {
    expect(await loadPars({ "ncc.html": "", "mo1.smil": daisy2Smil })).toEqual([
        { Text: "content.html#t1", Audio: "part1.mp3#t=0,2" },
    ]);
});

test("the page made from the SMIL of an audio-only book has no SMIL link", async () => {
    const { publication, mo } = createPublication({ "mo1.smil": daisy3Smil });
    publication.Metadata = new Metadata();
    publication.Metadata.AdditionalJSON = { "dtb:multimediaType": "audioNCX" };
    const link = new Link();
    link.Href = "mo1.smil";
    link.MediaOverlays = mo;
    publication.Spine = [link];
    publication.Resources = [];

    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "smil-link-"));
    try {
        const zip = await zipLoadPromise(await convertDaisyToReadiumWebPub(outputDir, publication, undefined));
        const { stream } = await zip.entryStreamPromise("mo1.xhtml");
        const html = (await streamToBufferPromise(stream)).toString("utf8");
        zip.freeDestroy();

        expect(html).toContain("data-src=\"Notas.xhtml#id_18\"");
        expect(html).not.toContain("<a ");
    } finally {
        fs.rmSync(outputDir, { recursive: true });
    }
});
