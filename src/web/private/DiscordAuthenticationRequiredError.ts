class DiscordAuthenticationRequiredError extends Error {
  constructor() {
    super('Discord authentication required');
    this.name = 'DiscordAuthenticationRequiredError';
  }
}

export default DiscordAuthenticationRequiredError;
