/**
 * FieldValidationMessage - Validation message shown outside of the form it belongs to.
 */

import { useLingui } from '@lingui/react/macro';
import { Text } from '@mantine/core';
import { FieldLabelTranslations } from '@postybirb/translations';
import type { ValidationMessage } from '@postybirb/types';
import { ValidationTranslation } from '../../../../i18n/validation-translation';

/** Messages that do not say which field they are about. */
const GENERIC_FIELD_MESSAGE = /^validation\.(field|select-field|datetime)\./;

/** Validation message, prefixed with its field label when the message alone is ambiguous. */
export function FieldValidationMessage({
  message,
}: {
  message: ValidationMessage;
}) {
  const { t } = useLingui();
  const { id, values, fieldLabel } = message;

  let label: string | undefined;
  if (fieldLabel && GENERIC_FIELD_MESSAGE.test(id)) {
    if (typeof fieldLabel === 'string') {
      const translation =
        FieldLabelTranslations[
          fieldLabel as keyof typeof FieldLabelTranslations
        ];
      label = translation ? t(translation) : fieldLabel;
    } else {
      label = fieldLabel.untranslated;
    }
  }

  return (
    <Text component="div" size="xs" lh={1.35}>
      {label && (
        <Text span inherit fw={600}>
          {label}:{' '}
        </Text>
      )}
      <ValidationTranslation id={id} values={values} />
    </Text>
  );
}
