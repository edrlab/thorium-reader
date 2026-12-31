interface CacheEntry<T> {
    publication: T;
    readers: number;
    retired: boolean;
    destroyed: boolean;
}

export interface PublicationLease<T> {
    readonly publication: T;
    release(): void;
}

export class PublicationCache<T extends { freeDestroy(): void }> {
    private readonly cached = new Map<string, T>();
    private readonly pending = new Map<string, Promise<T>>();
    private readonly entries = new WeakMap<T, CacheEntry<T>>();
    private readonly parse: (path: string) => Promise<T>;

    constructor(parse: (path: string) => Promise<T>) {
        this.parse = parse;
    }

    public get(path: string): T | undefined {
        return this.cached.get(path);
    }

    public cache(path: string, publication: T): void {
        if (!this.cached.has(path)) {
            this.entries.set(publication, {
                publication,
                readers: 0,
                retired: false,
                destroyed: false,
            });
            this.cached.set(path, publication);
        }
    }

    public remove(path: string): void {
        this.pending.delete(path);
        const publication = this.cached.get(path);
        this.cached.delete(path);
        if (publication) {
            this.retire(publication);
        }
    }

    public async load(path: string): Promise<T> {
        const publication = await (this.cached.get(path) ?? this.pending.get(path) ?? this.startLoad(path));
        // A later cache hit can finish and remove the publication before this caller resumes.
        if (this.cached.get(path) !== publication) {
            throw new Error("Publication load invalidated");
        }
        return publication;
    }

    public async acquire(path: string): Promise<PublicationLease<T>> {
        const publication = await this.load(path);
        const entry = this.entries.get(publication);
        // Eviction can run between the load check and this continuation.
        if (!entry || entry.retired || this.cached.get(path) !== publication) {
            throw new Error("Publication load invalidated");
        }
        entry.readers++;
        let released = false;
        return {
            publication,
            release: () => {
                if (released) {
                    return;
                }
                released = true;
                entry.readers--;
                this.destroyIfRetired(entry);
            },
        };
    }

    private startLoad(path: string): Promise<T> {
        // Removal can be followed by another load before this parse settles.
        // Only the current promise owns the cache entry and its cleanup.
        const loading: Promise<T> = this.parse(path).then((publication) => {
            if (this.pending.get(path) !== loading) {
                this.retire(publication);
                throw new Error("Publication load invalidated");
            }
            const existing = this.cached.get(path);
            if (existing && existing !== publication) {
                this.retire(publication);
                return existing;
            }
            if (!this.entries.has(publication)) {
                this.entries.set(publication, {
                    publication,
                    readers: 0,
                    retired: false,
                    destroyed: false,
                });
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

    private retire(publication: T): void {
        let entry = this.entries.get(publication);
        if (!entry) {
            entry = {
                publication,
                readers: 0,
                retired: true,
                destroyed: false,
            };
            this.entries.set(publication, entry);
        } else {
            entry.retired = true;
        }
        this.destroyIfRetired(entry);
    }

    private destroyIfRetired(entry: CacheEntry<T>): void {
        if (entry.retired && entry.readers === 0 && !entry.destroyed) {
            entry.destroyed = true;
            entry.publication.freeDestroy();
        }
    }
}
