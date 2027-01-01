import { ScheduleType } from '@postybirb/types';
import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement, type ReactNode } from 'react';
import type { Root } from 'react-dom/client';

let createRoot: typeof import('react-dom/client').createRoot;
let MantineProvider: typeof import('@mantine/core').MantineProvider;
let ScheduleForm: typeof import('./schedule-form').ScheduleForm;

jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join('') }),
}));
jest.mock('../../../../../hooks', () => ({
  useLocale: () => ({
    cronstrueLocale: 'en',
    hourCycle: 'h24',
    amPmLabels: { am: 'AM', pm: 'PM' },
    weekdays: ['0', '1', '2', '3', '4', '5', '6'].map((value) => ({
      value,
      label: value,
    })),
    formatDateTime: String,
    formatRelativeTime: String,
  }),
}));
jest.mock('../../../../shared/index', () => ({
  DateTimePickerWithLocalization: () => null,
}));

describe('ScheduleForm recurring schedule', () => {
  let browser: Window;
  let container: HTMLDivElement;
  let root: Root;
  const onChange = jest.fn();
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeAll(async () => {
    browser = new Window({ url: 'http://localhost' });
    const globals: Record<string, unknown> = {
      window: browser,
      document: browser.document,
      Document: browser.Document,
      navigator: browser.navigator,
      localStorage: browser.localStorage,
      HTMLElement: browser.HTMLElement,
      Element: browser.Element,
      Node: browser.Node,
      ShadowRoot: browser.ShadowRoot,
      MutationObserver: browser.MutationObserver,
      ResizeObserver: browser.ResizeObserver,
      getComputedStyle: browser.getComputedStyle.bind(browser),
      requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
      cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
      IS_REACT_ACT_ENVIRONMENT: true,
      React,
    };
    Object.entries(globals).forEach(([key, value]) => {
      originalGlobals.set(
        key,
        Object.getOwnPropertyDescriptor(globalThis, key),
      );
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: true,
        value,
      });
    });
    ({ createRoot } = await import('react-dom/client'));
    ({ MantineProvider } = await import('@mantine/core'));
    ({ ScheduleForm } = await import('./schedule-form'));
  });

  beforeEach(() => {
    onChange.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  afterAll(async () => {
    await browser.happyDOM.close();
    originalGlobals.forEach((descriptor, key) => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  });

  function renderForm(cron: string) {
    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(ScheduleForm, {
            schedule: { scheduleType: ScheduleType.RECURRING, cron },
            isScheduled: true,
            onChange,
          }),
        ),
      ),
    );
  }

  const getMode = () =>
    container.querySelector<HTMLInputElement>('input[type="radio"]:checked')
      ?.value;
  const getCronInput = () =>
    container.querySelector<HTMLInputElement>(
      'input[placeholder="0 9 * * 1-5"]',
    );
  const clickTab = (label: string) => {
    const tab = [
      ...container.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((element) => element.textContent === label);
    act(() => tab?.click());
  };

  it.each(['0 20 1,2,3 * *', '0 9 * * 1-5'])(
    'opens the saved expression "%s" in custom mode without changing it',
    (cron) => {
      renderForm(cron);

      expect(getMode()).toBe('custom');
      expect(getCronInput()?.value).toBe(cron);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it('opens a schedule the builder can show in builder mode', () => {
    renderForm('30 20 * * 1,3');

    expect(getMode()).toBe('builder');
    expect(getCronInput()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('starts a new recurring schedule in builder mode', () => {
    renderForm('0 20 1,2,3 * *');
    clickTab('Once');
    clickTab('Recurring');

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ cron: '0 9 * * 5' }),
      true,
    );
    expect(getMode()).toBe('builder');
  });
});
