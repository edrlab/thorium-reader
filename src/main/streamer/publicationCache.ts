export class PublicationCache<T extends { freeDestroy(): void }> {
    private readonly cached = new Map<string, T>();
    private readonly pending = new Map<string, Promise<T>>();
    private readonly activeRequests = new WeakMap<T, number>();
    private readonly parse: (path: string) => Promise<T>;

    constructor(parse: (path: string) => Promise<T>) {
        this.parse = parse;
    }

    public get(path: string): T | undefined {
        return this.cached.get(path);
    }

    public cache(path: string, publication: T): void {
        if (!this.cached.has(path)) {
            this.cached.set(path, publication);
        }
    }

    public remove(path: string): void {
        this.pending.delete(path);
        const publication = this.cached.get(path);
        this.cached.delete(path);
        if (publication && !this.activeRequests.has(publication)) {
            publication.freeDestroy();
        }
    }

    // Eviction must stop new requests immediately, but the ZIP descriptor is shared
    // with transformations and response streams still reading from the old publication.
    public retain(path: string, publication: T) {
        if (this.cached.get(path) !== publication) {
            throw new Error("Publication load invalidated");
        }
        this.activeRequests.set(publication, (this.activeRequests.get(publication) || 0) + 1);
        return {
            publication,
            [Symbol.dispose]: () => {
                const remaining = this.activeRequests.get(publication) - 1;
                if (remaining) {
                    this.activeRequests.set(publication, remaining);
                } else {
                    this.activeRequests.delete(publication);
                    if (this.cached.get(path) !== publication) publication.freeDestroy();
                }
            },
        };
    }

    public async load(path: string): Promise<T> {
        const publication = await (this.cached.get(path) ?? this.pending.get(path) ?? this.startLoad(path));
        // A later cache hit can finish and remove the publication before this caller resumes.
        if (this.cached.get(path) !== publication) {
            throw new Error("Publication load invalidated");
        }
        return publication;
    }

    private startLoad(path: string): Promise<T> {
        // Removal can be followed by another load before this parse settles.
        // Only the current promise owns the cache entry and its cleanup.
        const loading: Promise<T> = this.parse(path).then((publication) => {
            if (this.pending.get(path) !== loading) {
                publication.freeDestroy();
                throw new Error("Publication load invalidated");
            }
            const existing = this.cached.get(path);
            if (existing && existing !== publication) {
                publication.freeDestroy();
                return existing;
            }
            this.cached.set(path, publication);
            return publication;
        }).finally(() => {
            if (this.pending.get(path) === loading) {
                this.pending.delete(path);
            }
        });
        this.pending.set(path, loading);
        return loading;
    }
}
