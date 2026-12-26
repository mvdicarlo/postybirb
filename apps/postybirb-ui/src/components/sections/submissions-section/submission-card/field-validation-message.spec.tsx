import { MantineProvider } from '@mantine/core';
import type { ValidationMessage } from '@postybirb/types';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FieldValidationMessage } from './field-validation-message';

jest.mock('@lingui/react/macro', () => ({
  useLingui: () => ({ t: (label: string) => label }),
}));
jest.mock('@postybirb/translations', () => ({
  FieldLabelTranslations: { category: 'Category', title: 'Title' },
}));
jest.mock('../../../../i18n/validation-translation', () => ({
  ValidationTranslation: ({ id }: { id: string }) => id,
}));

describe('FieldValidationMessage', () => {
  const originalReact = Object.getOwnPropertyDescriptor(globalThis, 'React');

  beforeAll(() => {
    Object.defineProperty(globalThis, 'React', {
      configurable: true,
      value: React,
    });
  });
  afterAll(() => {
    if (originalReact)
      Object.defineProperty(globalThis, 'React', originalReact);
    else Reflect.deleteProperty(globalThis, 'React');
  });

  function renderText(message: Partial<ValidationMessage>) {
    return renderToStaticMarkup(
      <MantineProvider>
        <FieldValidationMessage
          message={{ values: {}, ...message } as ValidationMessage}
        />
      </MantineProvider>,
    )
      .replace(/<style.*?<\/style>/gs, '')
      .replace(/<[^>]+>/g, '');
  }

  it('names the field of a generic message', () => {
    expect(
      renderText({ id: 'validation.field.required', fieldLabel: 'category' }),
    ).toBe('Category: validation.field.required');
  });

  it('supports untranslated labels', () => {
    expect(
      renderText({
        id: 'validation.field.required',
        fieldLabel: { untranslated: 'Custom' },
      }),
    ).toBe('Custom: validation.field.required');
  });

  it('does not repeat the field when the message already names it', () => {
    expect(
      renderText({ id: 'validation.title.min-length', fieldLabel: 'title' }),
    ).toBe('validation.title.min-length');
  });

  it('shows only the message when there is no label', () => {
    expect(renderText({ id: 'validation.field.required' })).toBe(
      'validation.field.required',
    );
  });
});
