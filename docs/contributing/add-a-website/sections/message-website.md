# Support Sending Messages

All website implementation that need to post files to their respective websites must
implement the `MessageWebsite<T>` interface.

## Sample

```ts
class FooMessageSubmission extends BaseWebsiteOptions {
  @TitleField({ required: true })
  declare title: string;

  @DescriptionField({ descriptionType: DescriptionType.HTML })
  declare description: DescriptionValue;

  @RatingField({ required: true })
  declare rating: SubmissionRating;
}

@WebsiteMetadata({
  name: 'foo',
  displayName: 'Foo',
})
@UserLoginFlow('https://foo.net/login')
export default class Foo extends Website<FooAccountData> implements MessageWebsite<FooMessageSubmission> {
  protected BASE_URL = 'https://foo.net';

  createMessageModel(): FooMessageSubmission {
    return new FooMessageSubmission();
  }

  async onPostMessageSubmission(
    postData: PostData<FooMessageSubmission>,
    cancellationToken: CancellationToken,
  ): Promise<PostResponse> {
    cancellationToken.throwIfAborted();
    // Build and send the message post here
  }

  async onValidateMessageSubmission(
    postData: PostData<FooMessageSubmission>,
  ): Promise<SimpleValidationResult> {
    const validator = this.createValidator<FooMessageSubmission>();

    return validator.result;
  }
}
```

### Sample Explained

#### FooMessageSubmission

The class that you pass into the `MessageWebsite<T>` is responsible for the population of data
and fields that users can fill in to customize their submission. You can read more about
how to specify form data [here](./defining-submission-data.md).

The general rule of thumb is to try and emulate most of the options provided to a user
in the actual form.

#### createMessageModel

This is the method responsible for returning an object of the generic type passed into
the `MessageWebsite` interface. This method is called when a user adds a website into their
submission. In most cases this method will be pretty boiler-plate, but also allows for
the injection of account specific data if needed or convenient on form data creation.

#### onPostMessageSubmission

This is where the actual logic to submit a submission to any particular website is.
Check `cancellationToken.throwIfAborted()` inside loops, and return results via
`PostResponse.fromWebsite(this)` (e.g. `.withSourceUrl(url)`, `.withException(error)`).

#### onValidateMessageSubmission

This method is where any additional validations can occur that are not fulfilled by
decorator-based validations. You can read more about validations [here](./validation.md).
