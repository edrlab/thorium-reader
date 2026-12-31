import { expect, test } from "@jest/globals";

import { MediaOverlayNode } from "@r2-shared-js/models/media-overlay";
import { Publication } from "@r2-shared-js/models/publication";
import { lazyLoadMediaOverlays } from "@r2-shared-js/parser/epub-daisy-common";
import { bufferToStream } from "@r2-utils-js/_utils/stream/BufferUtils";

// DAISY 3 (ANSI/NISO Z39.86) wraps the text and audio of a note reference in a link
const smil = `<?xml version="1.0" encoding="utf-8"?>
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

test("a SMIL link inside a par keeps the text and audio it wraps", async () => {
    const publication = new Publication();
    publication.AddToInternal("zip", {
        entryStreamPromise: async () => ({ stream: bufferToStream(Buffer.from(smil)) }),
        getEntries: async () => ["mo1.smil"],
        hasEntry: () => true,
    });
    const mo = new MediaOverlayNode();
    mo.SmilPathInZip = "mo1.smil";

    await lazyLoadMediaOverlays(publication, mo);

    const pars = mo.Children[0].Children;
    expect(pars.map(({ Text, Audio }) => ({ Text, Audio }))).toEqual([
        { Text: "Notas.xml#id_18", Audio: "part0000.mp3#t=32.574,33.815" },
        { Text: "Notas.xml#id_19", Audio: "part0000.mp3#t=33.815,35" },
    ]);
});
