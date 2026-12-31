import type { AccountId } from '@postybirb/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import accountApi from '../../../../api/account.api';
import remoteApi from '../../../../api/remote.api';
import { useAccount } from '../../../../stores';
import {
  createLoginHttpErrorHandler,
  notifyLoginSuccess,
} from '../../../website-login-views/helpers';

/**
 * Checks whether an account is logged in while its login page is being used.
 * Shared by the ways to show such a page.
 */
export function useLoginCheck(accountId: AccountId, src: string) {
  const [currentUrl, setCurrentUrl] = useState(src);

  // Subscribe to account state for real-time login status updates
  const account = useAccount(accountId);
  const isLoggedIn = account?.isLoggedIn ?? false;
  const username = account?.username;

  // Track to which account we've shown the success notification to avoid duplicates
  const hasShownSuccessNotification = useRef<string | null>(null);

  // Ref mirror of the current URL so the login-check loop always reads the
  // latest value without the callback being re-created (which would re-register
  // every webview listener) on each navigation.
  const currentUrlRef = useRef(src);
  useEffect(() => {
    currentUrlRef.current = currentUrl;
  }, [currentUrl]);

  // True while a login check is actively running.
  const isCheckingRef = useRef(false);

  // Set whenever a new check is requested while one is already running.
  // Guarantees a trailing re-run so the FINAL page/session state is always the
  // one we report — this is what fixes stale "not logged in" results.
  const rerunRequestedRef = useRef(false);

  /**
   * Run a login check. Safe (and cheap) to call as often as needed:
   * - If no check is running, it starts one immediately.
   * - If a check is already running, it flags a trailing re-run so the loop
   *   runs again with the latest cookies/URL once the current pass finishes.
   *
   * This coalesces bursts of navigation events into a single in-flight check
   * plus (at most) one queued follow-up, while never dropping the most recent
   * request. The loop keeps draining requests so the last observed state
   * always wins.
   */
  const runLoginCheck = useCallback(async () => {
    // Always mark that a(nother) check has been requested.
    rerunRequestedRef.current = true;

    // If a check is already running, the running loop will pick this up.
    if (isCheckingRef.current) {
      return;
    }

    isCheckingRef.current = true;
    try {
      while (rerunRequestedRef.current) {
        rerunRequestedRef.current = false;
        try {
          await remoteApi.setCookiesAndLocalStorage(
            accountId,
            currentUrlRef.current,
          );
          await accountApi.refreshLogin(accountId);
        } catch {
          // Transient failures (network blips during login) are expected and
          // will be re-checked on the next navigation or cookie change. Don't
          // spam notifications.
        }
      }
    } finally {
      isCheckingRef.current = false;
    }
  }, [accountId]);

  // Show notification on first successful login
  useEffect(() => {
    if (
      isLoggedIn &&
      hasShownSuccessNotification.current !== accountId &&
      account
    ) {
      hasShownSuccessNotification.current = accountId;
      notifyLoginSuccess(account);
      remoteApi
        .setCookiesAndLocalStorage(accountId, currentUrl)
        .catch(createLoginHttpErrorHandler());
    }
  }, [isLoggedIn, username, account?.name, accountId, account, currentUrl]);

  return { account, currentUrl, setCurrentUrl, runLoginCheck };
}
