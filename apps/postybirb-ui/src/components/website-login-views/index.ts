/**
 * Registry of custom login view components for websites.
 * Maps website login component names to their React components.
 */

import { Adore34LoginView } from './adore34';
import { BlueskyLoginView } from './bluesky';
import { CustomLoginView } from './custom';
import { DiscordLoginView } from './discord';
import { E621LoginView } from './e621';
import { InkbunnyLoginView } from './inkbunny';
import { InstagramLoginView } from './instagram';
import { MegalodonLoginView } from './megalodon';
import { MisskeyLoginView } from './misskey';
import { PhilomenaLoginView } from './philomena';
import { PrometheusLoginView } from './prometheus';
import { SofurryLoginView } from './sofurry';
import { SubscribeStarAdultLoginView } from './subscribe-star-adult';
import { TailspaceLoginView } from './tailspace';
import { TelegramLoginView } from './telegram';
import { TwitterLoginView } from './twitter';
import { YiffPartyLoginView } from './yiff-party';
import type { LoginViewComponent } from './types';

// Re-export types and helpers
export {
  createLoginHttpErrorHandler,
  notifyInfo,
  notifyLoginError,
  notifyLoginFailed,
} from './helpers';
export { LoginViewContainer } from './login-view-container';
export type { LoginViewComponent, LoginViewProps } from './types';

/**
 * Registry mapping loginComponentName to login view components.
 * The key must match the `loginComponentName` from the website's CustomLoginType.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const loginViewRegistry: Record<string, LoginViewComponent<any>> = {
  Adore34: Adore34LoginView,
  Bluesky: BlueskyLoginView,
  Custom: CustomLoginView,
  Discord: DiscordLoginView,
  Friendica: MegalodonLoginView,
  GoToSocial: MegalodonLoginView,
  Inkbunny: InkbunnyLoginView,
  Instagram: InstagramLoginView,
  Mastodon: MegalodonLoginView,
  Misskey: MisskeyLoginView,
  Philomena: PhilomenaLoginView,
  Pixelfed: MegalodonLoginView,
  Pleroma: MegalodonLoginView,
  Prometheus: PrometheusLoginView,
  Sofurry: SofurryLoginView,
  SubscribeStarAdult: SubscribeStarAdultLoginView,
  Tailspace: TailspaceLoginView,
  Telegram: TelegramLoginView,
  Twitter: TwitterLoginView,
  Wafrn: MegalodonLoginView,
  YiffParty: YiffPartyLoginView,
  e621: E621LoginView,
};

/**
 * Get the custom login view component for a website.
 * @param loginComponentName - The name from CustomLoginType.loginComponentName
 * @returns The login view component, or undefined if not found
 */
export function getLoginViewComponent(
  loginComponentName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): LoginViewComponent<any> | undefined {
  return loginViewRegistry[loginComponentName];
}

/**
 * Check if a custom login view exists for a website.
 * @param loginComponentName - The name from CustomLoginType.loginComponentName
 */
export function hasLoginViewComponent(loginComponentName: string): boolean {
  return loginComponentName in loginViewRegistry;
}
