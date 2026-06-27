export interface FileMeta {
    tags: string[];
    note?: string;
    lastModified?: number;
}

export interface MiningData {
    customTags: string[];
    fileMetadata: Record<string, FileMeta>;
}
