export interface MiningSettings {
    miningFolderPath: string;
    mdFileName: string;
    dropboxAppKey: string;
    dropboxAccessToken: string;
    dropboxRefreshToken: string;
    dropboxPkceVerifier: string;
}

export const DEFAULT_SETTINGS: MiningSettings = {
    miningFolderPath: 'Mining',
    mdFileName: 'MiningNotes.md',
    dropboxAppKey: '',
    dropboxAccessToken: '',
    dropboxRefreshToken: '',
    dropboxPkceVerifier: '',
};
