import 'express-session';

declare module 'express-session' {
  interface SessionData {
    discordOAuthState?: string;
    discordOAuthStateExpiresAt?: number;
    discordOAuthReturnTo?: string;
    discordUserId?: string;
    modmailCsrf?: string;
    modmailRoleCheckedAt?: number;
  }
}
