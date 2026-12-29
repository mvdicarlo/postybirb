import {
  FieldAggregateType,
  SelectFieldType,
  SelectOption,
} from '@postybirb/form-builder';
import { ValidatorParams } from './validator.type';

function isSelectField(field: FieldAggregateType): field is SelectFieldType {
  return field.formField === 'select';
}

export async function validateSelectFieldMinSelected({
  data,
  mergedWebsiteOptions,
  validator,
}: ValidatorParams) {
  const fields = mergedWebsiteOptions.getFormFields();
  for (const [fieldName, field] of Object.entries(fields)) {
    if (!isSelectField(field)) continue;

    const options = data.options[fieldName];
    const { minSelected } = field;
    if (!minSelected) continue;

    const selected = options?.length ?? 0;
    if (selected < minSelected) {
      validator.error(
        'validation.select-field.min-selected',
        {
          currentSelected: selected,
          minSelected,
        },
        fieldName,
      );
    }
  }
}

/**
 * Validates that the selected value(s) for a select field are among the valid options.
 */
export async function validateSelectFieldValidOptions({
  data,
  mergedWebsiteOptions,
  validator,
  websiteInstance,
}: ValidatorParams) {
  const formProperties = websiteInstance.getFormProperties();
  const fields = mergedWebsiteOptions.getFormFields(formProperties);
  const matchesConditions = (conditions: SelectFieldType['enableWhen']) =>
    conditions?.every(([name, allowed]) =>
      allowed.includes(data.options[name]),
    ) ?? true;

  for (const [fieldName, field] of Object.entries(fields)) {
    if (!isSelectField(field) || !Array.isArray(field.options)) continue;

    const currentValue = data.options[fieldName];
    if (
      currentValue === undefined ||
      currentValue === null ||
      currentValue === ''
    )
      continue;

    const visible = field.showWhen
      ? matchesConditions(field.showWhen)
      : !field.hidden;
    if (!visible || !matchesConditions(field.enableWhen)) continue;

    const availableOptions = new Set(flattenSelectOptions(field.options));
    const hasAccountOptions = field.derive?.some(
      ({ key, populate }) =>
        populate === 'options' && Array.isArray(formProperties[key]),
    );
    // A fetched empty list is authoritative; a missing list is not.
    if (!availableOptions.size && !hasAccountOptions) continue;

    const selected = field.allowMultiple
      ? Array.isArray(currentValue)
        ? currentValue
        : []
      : [currentValue];
    const invalidOptions = selected.filter(
      (value) => !availableOptions.has(value),
    );
    if (invalidOptions.length > 0) {
      validator.error(
        'validation.select-field.invalid-option',
        { invalidOptions },
        fieldName,
      );
    }
  }
}

/**
 * Helper function to flatten nested select options into a single array of values
 */
function flattenSelectOptions(options: SelectOption[]): string[] {
  const result: string[] = [];

  for (const option of options) {
    if (option.value !== undefined) {
      result.push(String(option.value));
    }
    if ('items' in option && Array.isArray(option.items)) {
      result.push(...flattenSelectOptions(option.items));
    }
  }

  return result;
}
