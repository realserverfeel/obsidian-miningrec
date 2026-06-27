import { requestUrl } from 'obsidian';

export interface DropboxTokens {
    accessToken: string;
    refreshToken: string;
}

export class DropboxClient {
    /** Redirect URI 固定，在 Dropbox App Console 的 Redirect URIs 里也填这个 */
    static readonly REDIRECT_URI = 'obsidian://mining-dropbox-auth';

    constructor(
        private readonly appKey: string,
        private accessToken: string,
        private readonly refreshToken?: string,
        private readonly onTokenRefreshed?: (newToken: string) => Promise<void>
    ) {}

    // ── PKCE helpers ──────────────────────────────────────────────────────────

    static generateVerifier(): string {
        const array = new Uint8Array(32);
        crypto.getRandomValues(array);
        return btoa(String.fromCharCode(...array))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    }

    static async generateChallenge(verifier: string): Promise<string> {
        const data = new TextEncoder().encode(verifier);
        const digest = await crypto.subtle.digest('SHA-256', data);
        return btoa(String.fromCharCode(...new Uint8Array(digest)))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    }

    static buildAuthUrl(appKey: string, challenge: string): string {
        const params = new URLSearchParams({
            client_id: appKey,
            response_type: 'code',
            redirect_uri: DropboxClient.REDIRECT_URI,
            code_challenge: challenge,
            code_challenge_method: 'S256',
            token_access_type: 'offline',
        });
        return `https://www.dropbox.com/oauth2/authorize?${params.toString()}`;
    }

    static async exchangeCode(
        code: string,
        verifier: string,
        appKey: string
    ): Promise<DropboxTokens> {
        const resp = await requestUrl({
            url: 'https://api.dropboxapi.com/oauth2/token',
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code,
                grant_type: 'authorization_code',
                redirect_uri: DropboxClient.REDIRECT_URI,
                client_id: appKey,
                code_verifier: verifier,
            }).toString(),
        });
        return {
            accessToken: resp.json.access_token as string,
            refreshToken: (resp.json.refresh_token as string) ?? '',
        };
    }

    // ── Token Refresh & Retry ──────────────────────────────────────────────────

    async refreshAccessToken(): Promise<string | null> {
        if (!this.refreshToken || !this.appKey) return null;
        try {
            console.log('[MiningSync] Refreshing Dropbox Access Token...');
            const resp = await requestUrl({
                url: 'https://api.dropboxapi.com/oauth2/token',
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    grant_type: 'refresh_token',
                    refresh_token: this.refreshToken,
                    client_id: this.appKey,
                }).toString(),
            });
            const newToken = resp.json.access_token as string;
            if (newToken) {
                console.log('[MiningSync] Successfully refreshed Dropbox Access Token.');
                if (this.onTokenRefreshed) {
                    await this.onTokenRefreshed(newToken);
                }
                this.accessToken = newToken;
                return newToken;
            }
            return null;
        } catch (e) {
            console.error('[MiningSync] Failed to refresh Dropbox access token:', e);
            return null;
        }
    }

    private async requestWithRetry(
        url: string,
        options: {
            method: string;
            headers?: Record<string, string>;
            body?: string;
        },
        maxRetries: number = 3
    ): Promise<any> {
        let lastError: any;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                const resp = await requestUrl({
                    url,
                    method: options.method,
                    headers: {
                        'Authorization': `Bearer ${this.accessToken}`,
                        ...options.headers,
                    },
                    body: options.body,
                });
                return resp;
            } catch (e: any) {
                lastError = e;
                if (e && (e.status === 401 || e.statusCode === 401)) {
                    console.log('[MiningSync] Got 401 error. Attempting token refresh...');
                    const refreshed = await this.refreshAccessToken();
                    if (refreshed) {
                        console.log('[MiningSync] Retrying original request with new token...');
                        try {
                            const resp = await requestUrl({
                                url,
                                method: options.method,
                                headers: {
                                    'Authorization': `Bearer ${refreshed}`,
                                    ...options.headers,
                                },
                                body: options.body,
                            });
                            return resp;
                        } catch (e2: any) {
                            lastError = e2;
                        }
                    }
                    break; // Don't retry network-level on 401 after token refresh attempt
                }
                // Network-level errors: retry with backoff
                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 1000;
                    console.log(`[MiningSync] Request failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms:`, e?.message ?? e);
                    await new Promise(r => setTimeout(r, delay));
                }
            }
        }
        throw lastError;
    }

    // ── File metadata ─────────────────────────────────────────────────────────

    /** Returns server_modified timestamp (ms) or null if file doesn't exist */
    async getServerModified(dropboxPath: string): Promise<{ ts: number } | { error: string }> {
        try {
            const resp = await this.requestWithRetry('https://api.dropboxapi.com/2/files/get_metadata', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: dropboxPath }),
            });
            const modified = resp.json.server_modified as string | undefined;
            return modified ? { ts: new Date(modified).getTime() } : { error: '文件不存在' };
        } catch (e: any) {
            const msg = e?.message ?? String(e);
            console.error('[MiningSync] getServerModified error:', msg);
            return { error: msg };
        }
    }

    /** List all file names in the App folder root */
    async listFiles(): Promise<string[]> {
        try {
            const resp = await this.requestWithRetry('https://api.dropboxapi.com/2/files/list_folder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: '' }),
            });
            return (resp.json.entries as any[])
                .filter((e: any) => e['.tag'] === 'file')
                .map((e: any) => e.name as string);
        } catch (e) {
            console.error('[MiningSync] listFiles error:', e);
            return [];
        }
    }

    // ── Download ──────────────────────────────────────────────────────────────

    async downloadText(dropboxPath: string): Promise<{ text: string } | { error: string }> {
        try {
            const resp = await this.requestWithRetry('https://content.dropboxapi.com/2/files/download', {
                method: 'POST',
                headers: {
                    'Dropbox-API-Arg': JSON.stringify({ path: dropboxPath }),
                    'Content-Type': '',
                },
            });
            return { text: resp.text };
        } catch (e: any) {
            const msg = e?.message ?? String(e);
            console.error('[MiningSync] Download text error', msg);
            return { error: msg };
        }
    }

    async downloadBinary(dropboxPath: string): Promise<ArrayBuffer | null> {
        try {
            const resp = await this.requestWithRetry('https://content.dropboxapi.com/2/files/download', {
                method: 'POST',
                headers: {
                    'Dropbox-API-Arg': JSON.stringify({ path: dropboxPath }),
                    'Content-Type': '',
                },
            });
            return resp.arrayBuffer;
        } catch (e) {
            console.error('[MiningSync] Download binary error', e);
            return null;
        }
    }
}
