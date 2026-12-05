import 'express-session';

declare module 'express-session' {
  interface SessionData {
    discordOAuthState?: string;
    discordOAuthStateExpiresAt?: number;
    discordUserId?: string;
    modmailCsrf?: string;
    modmailRoleCheckedAt?: number;
  }
}
