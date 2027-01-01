import { it, jest } from "@jest/globals";
import { strict as assert } from "node:assert";
import * as path from "node:path";
import { text } from "node:stream/consumers";
import { Zip1 } from "@r2-utils-js/_utils/zip/zip1";
import { PublicationCache } from "readium-desktop/main/streamer/publicationCache";

function publication() {
    return {
        destroyed: 0,
        freeDestroy() {
            this.destroyed++;
        },
    };
}

type Book = ReturnType<typeof publication>;

it("lets pending EPUB reads finish after the reader closes, even when another request fails", async () => {
    const file = path.resolve("test/customization/profile/thorium_university_press/publications/jaune.epub");
    const cache = new PublicationCache(Zip1.loadPromise);
    const zip = await cache.load(file);
    const destroy = jest.spyOn(zip, "freeDestroy");
    const read = async () => {
        using request = cache.retain(file, zip);
        const { stream } = await request.publication.entryStreamPromise("META-INF/container.xml");
        return await text(stream);
    };
    const pending = read();
    assert.throws(() => {
        using other = cache.retain(file, zip);
        assert.equal(other.publication, zip);
        cache.remove(file);
        throw new Error("cancelled");
    }, /cancelled/);
    assert.equal(cache.get(file), undefined);
    assert.throws(() => cache.retain(file, zip), /invalidated/);
    assert.equal(destroy.mock.calls.length, 0);
    assert.match(await pending, /rootfile/);
    assert.equal(destroy.mock.calls.length, 1);
});

function pendingLoad() {
    let finish: (book: Book) => void;
    const promise = new Promise<Book>((resolve) => {
        finish = resolve;
    });
    return { finish, promise };
}

it("shares a pending parse by path and releases its result once", async () => {
    const pending = pendingLoad();
    const paths: string[] = [];
    const cache = new PublicationCache((path) => {
        paths.push(path);
        return path === "a" ? pending.promise : Promise.resolve(publication());
    });
    const first = cache.load("a");
    const second = cache.load("a");
    const other = await cache.load("b");
    assert.equal(cache.get("a"), undefined);
    const book = publication();
    pending.finish(book);
    assert.equal(await first, book);
    assert.equal(await second, book);
    assert.equal(await cache.load("a"), book);
    assert.deepEqual(paths, ["a", "b"]);
    cache.remove("a");
    cache.remove("a");
    assert.equal(book.destroyed, 1);
    assert.equal(cache.get("b"), other);
    assert.equal(other.destroyed, 0);
});

it("keeps a publication inserted while parsing and releases the unused result", async () => {
    const pending = pendingLoad();
    const cache = new PublicationCache(() => pending.promise);
    const loading = cache.load("a");
    const inserted = publication();
    cache.cache("a", inserted);
    const unused = publication();
    pending.finish(unused);
    assert.equal(await loading, inserted);
    assert.equal(unused.destroyed, 1);
    assert.equal(inserted.destroyed, 0);
    cache.remove("a");
    assert.equal(inserted.destroyed, 1);
    assert.equal(unused.destroyed, 1);
});

it("lets a failed parse be retried", async () => {
    let attempts = 0;
    const cache = new PublicationCache(async () => {
        if (++attempts === 1) {
            throw new Error("parse failed");
        }
        return publication();
    });
    await assert.rejects(cache.load("a"), /parse failed/);
    const book = await cache.load("a");
    assert.equal(cache.get("a"), book);
});

it("rejects all waiting loads if a later cache hit removes and replaces their publication", async () => {
    const pending = pendingLoad();
    const cache = new PublicationCache(() => pending.promise);
    const first = cache.load("a");
    const joined = cache.load("a");
    const book = publication();
    pending.finish(book);
    await pending.promise;

    assert.equal(await cache.load("a"), book);
    const hit = cache.load("a");
    cache.remove("a");
    const replacement = publication();
    cache.cache("a", replacement);

    await Promise.all([first, joined, hit].map(load => assert.rejects(load, /Publication load invalidated/)));
    assert.equal(book.destroyed, 1);
    assert.equal(cache.get("a"), replacement);
    assert.equal(replacement.destroyed, 0);
});

it("discards an invalidated load without clearing its pending replacement", async () => {
    const old = pendingLoad();
    const fresh = pendingLoad();
    let calls = 0;
    const cache = new PublicationCache(() => ++calls === 1 ? old.promise : fresh.promise);
    const stale = cache.load("a");
    cache.remove("a");
    const replacement = cache.load("a");
    const abandoned = publication();
    old.finish(abandoned);
    await assert.rejects(stale, /invalidated/);
    assert.equal(cache.get("a"), undefined);
    assert.equal(abandoned.destroyed, 1);
    const latest = cache.load("a");
    const book = publication();
    fresh.finish(book);
    assert.equal(await replacement, book);
    assert.equal(await latest, book);
    assert.equal(calls, 2);
    assert.equal(cache.get("a"), book);
    assert.equal(book.destroyed, 0);
});
