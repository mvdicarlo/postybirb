# Defining Submission / Form Data

To reduce the amount of files that are required to be generated during the implementation
of a website V4 attempts to solve this issue through the specification of user inputs
through classes implementing the `IWebsiteFormFields` or `FileWebsiteFormFields` interfaces.

This is further enhanced through custom decorators that define metadata that the UI can use
to automatically generate the form the user sees.

## Supported Fields Types

This is likely to be a growing list with more rich features as more websites with
more dynamic requirements are implemented.

- **@BooleanField** - Checkbox
- **@DateTimeField** - Date / time input
- **@DescriptionField** - Standard description field to be used for description retrieval.
- **@NumberField** - Number input
- **@RadioField** - Radio Input (best used when only a few choices are available)
- **@RatingField** - Radio input used for the specific selection of a submission rating.
- **@SelectField** - Dropdown selection (best used when more than 5 choices are available)
- **@TagField** - Standard tag field to be used for tag retrieval.
- **@TextField** - Text / Text Area
- **@TitleField** - Text

All field decorators share a common set of options defined by the `FieldType`
interface in `libs/form-builder/src/lib/types/field.ts` (e.g. `required`,
`defaultValue`, `defaultFrom`, `hidden`, `derive`, `showWhen`, `enableWhen`).

When a select's options are derived from account data, an empty array means
the account has no choices. Leave the data key unset if the choices haven't
been fetched. Saved choices missing from a fetched list are shown as
unavailable. On active fields, remove or replace them before posting.

## Defining Layout

The generated form uses a 12-column grid layout configured per field decorator:

- `section` - groups the field into a section. Well-known sections are `'common'`
  (fields shared by most websites) and `'website'` (website-specific options);
  other values are grouped below them.
- `span` - column span in the 12-column grid (1-12, defaults to `12` = full width).
- `order` - priority within the section (lower numbers appear first).
- `offset`, `responsive: { xs, sm, md, lg }`, and `breakRow` - finer positioning control.

Website-specific fields conventionally live in the `website` section, typically
two-per-row with `span: 6` or full width with `span: 12`:

```ts
@TextField({ label: 'replyToUrl', section: 'website', span: 6 })
replyToUrl?: string;
```

As standard practice, please keep the common fields that most websites share in a similar
layout and at the top (description, rating, tag, title). These usually need no explicit
`section`/`span` since they get a default placement.

## Adding Translation for Custom Labels

```ts
  @BooleanField({ label: 'feature', defaultValue: true })
  feature: boolean;
```

When you need to add a custom named field, you will also need to provide a simple english
translation for it as well. `label` in this case is more of a translation identifier and is
typed against the known label ids.

To add the `feature` label you need to update the following file.

**[field-translations](../../../../libs/translations/src/lib/field-translations.ts)**

```ts
export const FieldLabelTranslations = {
  // ...
  feature: msg`Feature`, // Add this to the properties
  // ...
};
```

Then run `yarn lingui:extract` so the new string is picked up by the translation catalogs.

If a label genuinely cannot be translated (e.g. it is NSFW and should not appear in public
translations, or the website itself provides no translation), you can bypass the catalog
with the `untranslated` escape hatch:

```ts
@TextField({ label: { untranslated: 'Webhook URL' } })
webhookUrl?: string;
```

## Sample Submission Class

```ts
class FooFileSubmission extends BaseWebsiteOptions {
  @TitleField({ required: true })
  declare title: string;

  @TagField()
  declare tags: TagValue;

  @DescriptionField({ descriptionType: DescriptionType.HTML })
  declare description: DescriptionValue;

  @RatingField({ required: true })
  declare rating: SubmissionRating;

  // Website-specific option; requires a 'feature' entry in FieldLabelTranslations
  @BooleanField({ label: 'feature', section: 'website', span: 6, defaultValue: true })
  feature: boolean;
}

class Foo extends Website<FooAccountData> implements FileWebsite<FooFileSubmission> {
  createFileModel(): FooFileSubmission {
    return new FooFileSubmission();
  }
}
```
