/**
 * LoginWebview - A polished webview component for website login.
 * Displays a webview with a toolbar containing refresh button, URL display,
 * login status indicator, and manual login check button.
 */

import { Box } from '@mantine/core';
import type { AccountId } from '@postybirb/types';
import { useEffect, useRef, useState } from 'react';
import { useLoginCheck } from './hooks/use-login-check';
import { LoginToolbar } from './login-toolbar';
import { ServerLoginWindow } from './server-login-window';
import type { WebviewTag } from './webview-tag';

interface LoginWebviewProps {
  /** The URL to load in the webview */
  src: string;
  /** The account ID for session partitioning */
  accountId: AccountId;
}

/**
 * Shows the login page of a website: in a webview in the desktop app, and in a
 * browser, which has none, through a window on the server.
 */
export function LoginWebview(props: LoginWebviewProps) {
  return window.electron ? (
    <AppLoginWebview {...props} />
  ) : (
    <ServerLoginWindow {...props} />
  );
}

/**
 * A polished webview component for website login.
 * Features a toolbar with refresh button, login check button, URL display,
 * login status indicator, plus a loading overlay while the page loads.
 */
function AppLoginWebview({ src, accountId }: LoginWebviewProps) {
  const [isLoading, setIsLoading] = useState(true);
  const webviewRef = useRef<WebviewTag | null>(null);
  const { account, currentUrl, setCurrentUrl, runLoginCheck } = useLoginCheck(
    accountId,
    src,
  );

  // Handle webview events
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return undefined;

    const handleStartLoading = () => {
      setIsLoading(true);
    };

    const handleStopLoading = () => {
      setIsLoading(false);
      // Automatic check after page finishes loading.
      runLoginCheck();
    };

    const handleDidNavigate = (event: Electron.DidNavigateEvent) => {
      setCurrentUrl(event.url);
      // Full navigation is a strong signal — check (coalesced with the
      // did-stop-loading check that follows once cookies have settled).
      runLoginCheck();
    };

    // SPA navigations (pushState, replaceState, hashchange) don't trigger
    // did-navigate or did-stop-loading — catch them explicitly
    const handleDidNavigateInPage = (
      event: Electron.DidNavigateInPageEvent,
    ) => {
      setCurrentUrl(event.url);
      runLoginCheck();
    };

    // Iframe navigations (OAuth callback frames, CAPTCHA frames)
    const handleFrameNavigation = () => {
      runLoginCheck();
    };

    // HTTP redirects (302 during OAuth flows) — the final landing page
    // may set cookies before did-stop-loading fires
    const handleRedirect = () => {
      runLoginCheck();
    };

    webview.addEventListener('did-start-loading', handleStartLoading);
    webview.addEventListener('did-stop-loading', handleStopLoading);
    webview.addEventListener('did-navigate', handleDidNavigate);
    webview.addEventListener('did-navigate-in-page', handleDidNavigateInPage);
    webview.addEventListener('did-frame-navigate', handleFrameNavigation);
    webview.addEventListener('did-redirect-navigation', handleRedirect);

    return () => {
      webview.removeEventListener('did-start-loading', handleStartLoading);
      webview.removeEventListener('did-stop-loading', handleStopLoading);
      webview.removeEventListener('did-navigate', handleDidNavigate);
      webview.removeEventListener(
        'did-navigate-in-page',
        handleDidNavigateInPage,
      );
      webview.removeEventListener('did-frame-navigate', handleFrameNavigation);
      webview.removeEventListener('did-redirect-navigation', handleRedirect);
      // Fire a final login check when the webview closes (user is done)
      runLoginCheck();
    };
  }, [runLoginCheck, setCurrentUrl]);

  // Handle refresh button click
  const handleRefresh = () => {
    if (webviewRef.current) {
      webviewRef.current.reload();
    }
  };

  const handleGoBack = () => webviewRef.current?.goBack();

  const handleGoForward = () => webviewRef.current?.goForward();

  // If user had navigated in webview and tries to change account (partition) to another webview
  // it throws 'The object has already navigated, so its partition cannot be changed.'
  // so we must recreate webview
  const lastAccount = useRef(accountId);
  const [resetWebview, setResetWebview] = useState(false);

  useEffect(() => {
    if (lastAccount.current !== accountId) {
      lastAccount.current = accountId;
      setCurrentUrl(src);
      setResetWebview(true);
    } else {
      setResetWebview(false);
    }
  }, [lastAccount, accountId, resetWebview, setCurrentUrl, src]);

  if (resetWebview) return null;

  return (
    <Box
      h="100%"
      style={{
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <LoginToolbar
        account={account}
        url={currentUrl}
        isLoading={isLoading}
        onGoBack={handleGoBack}
        onGoForward={handleGoForward}
        onRefresh={handleRefresh}
        // Kicks off a fresh authoritative check.
        onCheckLogin={runLoginCheck}
      />

      {/* Webview container */}
      <Box
        style={{
          flex: 1,
          position: 'relative',
          minHeight: 0,
        }}
      >
        <webview
          src={src}
          ref={(ref) => {
            webviewRef.current = ref as WebviewTag;
          }}
          style={{
            width: '100%',
            height: '100%',
          }}
          // eslint-disable-next-line react/no-unknown-property
          webpreferences="nativeWindowOpen=1"
          // eslint-disable-next-line react/no-unknown-property
          partition={`persist:${accountId}`}
          // eslint-disable-next-line react/no-unknown-property, @typescript-eslint/no-explicit-any
          allowpopups={'true' as any}
        />
      </Box>
    </Box>
  );
}
