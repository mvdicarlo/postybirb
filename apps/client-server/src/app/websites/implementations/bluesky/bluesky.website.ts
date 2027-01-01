// eslint-disable-next-line max-classes-per-file
import {
  $Typed,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyEmbedRecordWithMedia,
  AppBskyEmbedVideo,
  AppBskyFeedThreadgate,
  AppBskyVideoGetJobStatus,
  AppBskyVideoGetUploadLimits,
  AppBskyVideoUploadVideo,
  AtpAgent,
  AtUri,
  BlobRef,
  ComAtprotoLabelDefs,
  ComAtprotoRepoStrongRef,
} from '@atproto/api';
import { ReplyRef } from '@atproto/api/dist/client/types/app/bsky/feed/post';
import { isMention } from '@atproto/api/dist/client/types/app/bsky/richtext/facet';
import { JobStatus } from '@atproto/api/dist/client/types/app/bsky/video/defs';
import {
  BlueskyAccountData,
  BlueskyOAuthRoutes,
  FileType,
  ImageResizeProps,
  ISubmissionFile,
  LoginResult,
  OAuthRouteHandlers,
  PostData,
  PostResponse,
  SimpleValidationResult,
  SubmissionRating,
} from '@postybirb/types';
import {
  calculateImageResize,
  getFileTypeFromMimeType,
} from '@postybirb/utils/file-type';
import { setTimeout as delay } from 'timers/promises';
import { SetNonNullable } from 'type-fest';
import { BaseConverter } from '../../../post-parsers/models/description-node/converters/base-converter';
import { CancellationToken } from '../../../posting/cancellation-token';
import { PostingFile } from '../../../posting/models/posting-file';
import FileSize from '../../../utils/filesize.util';
import { SubmissionValidator } from '../../commons/validator';
import { DisableAds } from '../../decorators/disable-ads.decorator';
import { CustomLoginFlow } from '../../decorators/login-flow.decorator';
import { SupportsFiles } from '../../decorators/supports-files.decorator';
import { SupportsUsernameShortcut } from '../../decorators/supports-username-shortcut.decorator';
import { WebsiteMetadata } from '../../decorators/website-metadata.decorator';
import { DataPropertyAccessibility } from '../../models/data-property-accessibility';
import { FileWebsite } from '../../models/website-modifiers/file-website';
import { MessageWebsite } from '../../models/website-modifiers/message-website';
import { OAuthWebsite } from '../../models/website-modifiers/oauth-website';
import { WithCustomDescriptionParser } from '../../models/website-modifiers/with-custom-description-parser';
import { Website } from '../../website';
import { BlueskyConverter } from './bluesky-description-converter';
import {
  BlueskyFileSubmission,
  BlueskyWhoCanReply,
} from './models/bluesky-file-submission';
import { BlueskyMessageSubmission } from './models/bluesky-message-submission';

type LoggedInAgent = SetNonNullable<AtpAgent, 'session' | 'pdsUrl'>;

@WebsiteMetadata({ name: 'bluesky', displayName: 'BlueSky' })
@CustomLoginFlow()
@SupportsUsernameShortcut({
  id: 'bluesky',
  url: 'https://bsky.app/profile/$1',
  convert: (websiteName, shortcut) => {
    if (websiteName === 'bluesky' && shortcut === 'bluesky') {
      return '@$1';
    }

    return undefined;
  },
})
@SupportsFiles({
  acceptedMimeTypes: [
    'image/png',
    'image/jpeg',
    'image/gif',
    'video/mp4',
    'video/mov',
    'video/webm',
  ],
  acceptedFileSizes: {
    '*': 2_000_000,
    [FileType.VIDEO]: FileSize.megabytes(300),
  },
  fileBatchSize: 10,
})
@DisableAds()
export default class Bluesky
  extends Website<BlueskyAccountData>
  implements
    FileWebsite<BlueskyFileSubmission>,
    MessageWebsite<BlueskyMessageSubmission>,
    OAuthWebsite<BlueskyOAuthRoutes>,
    WithCustomDescriptionParser
{
  onAuthRoute: OAuthRouteHandlers<BlueskyOAuthRoutes> = {
    login: async (request) => {
      await this.setWebsiteData(request);
      const state = await this.login();
      return { result: state.isLoggedIn };
    },
  };

  protected BASE_URL = 'https://bsky.app/';

  readonly MAX_CHARS = 300;

  public externallyAccessibleWebsiteDataProperties: DataPropertyAccessibility<BlueskyAccountData> =
    { username: true, password: true, whoCanReplyConfigurable: true };

  private agent?: AtpAgent;

  private getLoggedInAgent(): LoggedInAgent {
    if (!this.agent?.hasSession) throw new Error('Not logged in');

    return this.agent as LoggedInAgent;
  }

  public async onLogin(): Promise<LoginResult> {
    const { username, password, serviceUrl } = this.websiteDataStore.getData();

    if (!username || !password) return { loggedIn: false };

    this.agent = new AtpAgent({ service: serviceUrl ?? 'https://bsky.social' });

    return this.agent
      .login({ identifier: username, password })
      .then((res) => {
        if (!res.success) return { loggedIn: false };

        this.populateWhoCanReply(this.getLoggedInAgent()).catch((e) =>
          this.logger.error('Failed to populate whoCanReply', e),
        );

        return { loggedIn: true, username: res.data.handle };
      })
      .catch((error) => {
        this.logger.error(error);
        return { loggedIn: false };
      });
  }

  private async populateWhoCanReply(agent: LoggedInAgent) {
    const lists = await agent.com.atproto.repo.listRecords({
      repo: agent.assertDid,
      collection: 'app.bsky.graph.list',
      limit: 100,
    });

    this.websiteDataStore.setData({
      ...this.websiteDataStore.getData(),
      whoCanReplyConfigurable: [
        {
          items: [
            { value: BlueskyWhoCanReply.Mention, label: 'Mentioned Users' },
            { value: BlueskyWhoCanReply.Following, label: 'Followed users' },
            { value: BlueskyWhoCanReply.Followers, label: 'Your followers' },
          ],
          label: '',
        },
        {
          label: 'Your lists',
          items: lists?.success
            ? lists.data.records.map((e) => ({
                label: e.value.name as string,
                value: e.uri,
              }))
            : [],
        },
      ],
    });
  }

  createFileModel(): BlueskyFileSubmission {
    return new BlueskyFileSubmission();
  }

  calculateImageResize(file: ISubmissionFile): ImageResizeProps | undefined {
    // https://github.com/bluesky-social/social-app/blob/main/src/lib/constants.ts
    return calculateImageResize(file, {
      maxWidth: 4000,
      maxHeight: 4000,
      maxBytes: 2_000_000,
    });
  }

  getDescriptionConverter(): BaseConverter {
    return new BlueskyConverter();
  }

  async onPostFileSubmission(
    postData: PostData<BlueskyFileSubmission>,
    files: PostingFile[],
    cancellationToken: CancellationToken,
  ): Promise<PostResponse> {
    cancellationToken.throwIfAborted();

    const agent = this.getLoggedInAgent();
    const reply = await this.getReplyRef(agent, postData.options.replyToUrl);

    const embed = await this.uploadEmbeds(agent, files, cancellationToken);
    const postResult = await this.createPost(postData, agent, embed, reply);

    return this.createPostResponse(postResult, postData, agent);
  }

  async onPostMessageSubmission(
    postData: PostData<BlueskyMessageSubmission>,
    cancellationToken: CancellationToken,
  ): Promise<PostResponse> {
    cancellationToken.throwIfAborted();

    const agent = this.getLoggedInAgent();
    const reply = await this.getReplyRef(agent, postData.options.replyToUrl);
    const postResult = await this.createPost(postData, agent, undefined, reply);

    return this.createPostResponse(postResult, postData, agent);
  }

  private async createPost(
    postData: PostData<BlueskyFileSubmission>,
    agent: LoggedInAgent,
    mediaEmbed:
      | undefined
      | $Typed<AppBskyEmbedImages.Main>
      | $Typed<AppBskyEmbedVideo.Main>,
    reply: ReplyRef | null,
  ) {
    let labels: $Typed<ComAtprotoLabelDefs.SelfLabels> | undefined;
    const contentLabels = postData.options.labelRating.filter(
      (label) => label !== '',
    );
    if (contentLabels.length) {
      labels = {
        values: contentLabels.map((val) => ({ val })),
        $type: 'com.atproto.label.defs#selfLabels',
      };
    }

    let embed:
      | undefined
      | $Typed<AppBskyEmbedImages.Main>
      | $Typed<AppBskyEmbedVideo.Main>
      | $Typed<AppBskyEmbedRecord.Main>
      | $Typed<AppBskyEmbedRecordWithMedia.Main>;

    if (postData.options.quotePostUrl) {
      const quotePost = await this.getPostCidAndUri(
        agent,
        postData.options.quotePostUrl,
      );

      const record: $Typed<AppBskyEmbedRecord.Main> = {
        $type: 'app.bsky.embed.record',
        record: quotePost,
      };

      if (mediaEmbed) {
        embed = {
          $type: 'app.bsky.embed.recordWithMedia',
          record,
          media: mediaEmbed,
        };
      } else {
        embed = record;
      }
    } else {
      embed = mediaEmbed;
    }

    const rt = await BlueskyConverter.getRichText(postData.options.description);

    const postResult = await agent.post({
      text: rt.text,
      facets: rt.facets,
      embed,
      labels,

      // Bsky throws error if we provide undefined reply unlike labels and embed
      ...(reply ? { reply } : {}),
    });
    return postResult;
  }

  private async createPostResponse(
    postResult: { uri: string },
    postData: PostData<BlueskyMessageSubmission | BlueskyFileSubmission>,
    agent: LoggedInAgent,
  ) {
    if (postResult && postResult.uri) {
      // Generate a permanent URL
      const hostname = this.getWebsiteData().appViewUrl ?? this.BASE_URL;
      const origin = `${hostname.includes('://') ? '' : 'https://'}${hostname}`;
      const postId = postResult.uri.slice(postResult.uri.lastIndexOf('/') + 1);
      const friendlyUrl = `${origin.padEnd(origin.length, '/')}profile/${agent.session.did}/post/${postId}`;

      // After the post has been made, check to see if we need to set a ThreadGate; these are the options to control who can reply to your post, and need additional calls
      if (postData.options.whoCanReplyGlobal) {
        await this.createThreadgate(
          agent,
          postResult.uri,
          postData.options.whoCanReplyGlobal,
          postData.options.whoCanReplyConfigurable,
        );
      }

      if (!postData.options.allowQuotePosts) {
        await this.createPostgate(agent, postResult.uri);
      }

      const response =
        PostResponse.fromWebsite(this).withSourceUrl(friendlyUrl);

      return response;
    }

    return PostResponse.fromWebsite(this)
      .withAdditionalInfo({ postResult })
      .withException(new Error('Unknown error occured'));
  }

  createMessageModel(): BlueskyMessageSubmission {
    return new BlueskyMessageSubmission();
  }

  async onValidateFileSubmission(
    postData: PostData<BlueskyFileSubmission>,
  ): Promise<SimpleValidationResult> {
    const validator = this.createValidator<BlueskyFileSubmission>();

    this.validateContentLabels(postData, validator);
    await this.validateDescription(postData, validator);
    this.validateReplyToUrl(postData, validator);
    await this.validateQuotePostUrl(postData, validator);

    const { images, videos, other, gifs } = this.countFileTypes(
      postData.submission.files.filter(
        (file) => !file.metadata?.ignoredWebsites?.includes(this.accountId),
      ),
    );

    // first condition also includes the case where there are gifs and videos
    if (
      (images !== 0 && videos !== 0) ||
      (images > 1 && gifs !== 0) ||
      videos > 1 ||
      gifs > 1 ||
      other !== 0
    ) {
      validator.error(
        'validation.bluesky.file.unsupported-combination-of-files',
        {},
      );
    }

    if (gifs > 0) {
      validator.warning('validation.bluesky.file.gif-conversion', {});
    }

    return validator.result;
  }

  async onValidateMessageSubmission(
    postData: PostData<BlueskyMessageSubmission>,
  ): Promise<SimpleValidationResult> {
    const validator = this.createValidator<BlueskyMessageSubmission>();

    await this.validateDescription(postData, validator);
    this.validateReplyToUrl(postData, validator);
    this.validateContentLabels(postData, validator);
    await this.validateQuotePostUrl(postData, validator);

    return validator.result;
  }

  private validateContentLabels(
    postData: PostData<BlueskyMessageSubmission | BlueskyFileSubmission>,
    validator: SubmissionValidator<
      BlueskyMessageSubmission | BlueskyFileSubmission
    >,
  ) {
    const { labelRating } = postData.options;
    if (!Array.isArray(labelRating)) {
      if (labelRating != null) {
        validator.error(
          'validation.select-field.invalid-option',
          { invalidOptions: [String(labelRating)] },
          'labelRating',
        );
      }
      return;
    }

    // Since bluesky rating is not mapped as other sites do
    // we should add warning, so users will not post unlabeled images
    //
    // Also we don't really want to make warning for undefined rating
    // because it is handled by default part validator
    if (
      postData.options.rating !== SubmissionRating.GENERAL &&
      labelRating.length === 1 &&
      labelRating[0] === ''
    ) {
      validator.warning(
        'validation.bluesky.label-rating.rating-matches-default',
        {},
        'labelRating',
      );
    }

    if (labelRating.includes('') && labelRating.length > 1) {
      validator.error(
        'validation.bluesky.label-rating.none-exclusive',
        {},
        'labelRating',
      );
    }
  }

  private async validateDescription(
    postData: PostData<BlueskyMessageSubmission | BlueskyFileSubmission>,
    validator: SubmissionValidator<
      BlueskyMessageSubmission | BlueskyFileSubmission
    >,
  ): Promise<void> {
    const { description } = postData.options;

    const rt = await BlueskyConverter.getRichText(description);

    if (rt.graphemeLength > this.MAX_CHARS) {
      validator.error(
        'validation.description.max-length',
        { maxLength: this.MAX_CHARS, currentLength: rt.graphemeLength },
        'description',
      );
    }

    // When RichText.detectFacets encounters invalid mention (user does not exists) it sets did to empty string
    const invalidMentions = rt.facets
      ?.filter((e) =>
        e.features.find((feature) => isMention(feature) && feature.did === ''),
      )
      .map((e) => rt.unicodeText.slice(e.index.byteStart, e.index.byteEnd));

    if (invalidMentions?.length) {
      validator.error(
        'validation.bluesky.description.invalid-mentions',
        { mentions: invalidMentions },
        'description',
      );
    }
  }

  private validateReplyToUrl(
    postData: PostData<BlueskyMessageSubmission | BlueskyFileSubmission>,
    validator: SubmissionValidator<
      BlueskyMessageSubmission | BlueskyFileSubmission
    >,
  ): void {
    const url = postData.options.replyToUrl;
    if (url?.trim() && !this.getPostIdFromUrl(url)) {
      validator.error(
        'validation.reply-url.invalid-reply-url',
        { error: '' },
        'replyToUrl',
      );
    }
  }

  //
  private async validateQuotePostUrl(
    postData: PostData<BlueskyMessageSubmission | BlueskyFileSubmission>,
    validator: SubmissionValidator<
      BlueskyMessageSubmission | BlueskyFileSubmission
    >,
  ): Promise<void> {
    const url = postData.options.quotePostUrl;
    if (url?.trim()) {
      try {
        await this.getPostCidAndUri(this.getLoggedInAgent(), url);
      } catch (e) {
        validator.error(
          'validation.quote-url.invalid-quote-url',
          {
            error: e && e instanceof Error ? e.message : String(e),
          },
          'quotePostUrl',
        );
      }
    }
  }

  private async getReplyRef(
    agent: LoggedInAgent,
    url?: string,
  ): Promise<ReplyRef | null> {
    if (!url?.trim()) return null;

    const postId = this.getPostIdFromUrl(url);
    if (!postId) throw new Error(`Invalid reply to url '${url}'`);

    // cf. https://atproto.com/blog/create-post#replies
    const parent = await agent.getPost(postId);
    const { reply } = parent.value;
    const root = reply ? reply.root : parent;
    return {
      root: { uri: root.uri, cid: root.cid },
      parent: { uri: parent.uri, cid: parent.cid },
    };
  }

  private async getPostCidAndUri(
    agent: LoggedInAgent,
    url: string,
  ): Promise<ComAtprotoRepoStrongRef.Main> {
    const postId = this.getPostIdFromUrl(url);
    if (!postId) throw new Error(`Invalid quote post url '${url}'`);

    // cf. https://atproto.com/blog/create-post#quote-posts
    const parent = await agent.getPost(postId);
    return {
      cid: parent.cid,
      uri: parent.uri,
    };
  }

  private getPostIdFromUrl(url: string): { repo: string; rkey: string } | null {
    // A regular web link like https://bsky.app/profile/{repo}/post/{id}
    const link = /\/profile\/([^/]+)\/post\/([a-zA-Z0-9.\-_~]+)/.exec(url);
    if (link) return { repo: link[1], rkey: link[2] };

    // Protocol link like at://did:plc:{repo}/app.bsky.feed.post/{id}
    const at =
      /(did:plc:[a-zA-Z0-9.\-_~]+)\/.+\.post\/([a-zA-Z0-9.\-_~]+)/.exec(url);
    if (at) return { repo: at[1], rkey: at[2] };

    return null;
  }

  private countFileTypes(files: (PostingFile | ISubmissionFile)[]): {
    images: number;
    videos: number;
    other: number;
    gifs: number;
  } {
    const counts = { images: 0, videos: 0, other: 0, gifs: 0 };
    for (const file of files) {
      const fileType = getFileTypeFromMimeType(file.mimeType);

      if (fileType === FileType.VIDEO) {
        ++counts.videos;
      } else if (
        file.fileName.endsWith('.gif') ||
        file.mimeType.startsWith('image/gif')
      ) {
        ++counts.gifs;
      } else if (fileType === FileType.IMAGE) {
        ++counts.images;
      } else {
        ++counts.other;
      }
    }
    return counts;
  }

  private async createThreadgate(
    agent: LoggedInAgent,
    postUri: string,
    whoCanReplyGlobal: NonNullable<BlueskyFileSubmission['whoCanReplyGlobal']>,
    whoCanReplyConfigurable?: string[],
  ) {
    const allow: (
      | $Typed<AppBskyFeedThreadgate.MentionRule>
      | $Typed<AppBskyFeedThreadgate.FollowingRule>
      | $Typed<AppBskyFeedThreadgate.FollowerRule>
      | $Typed<AppBskyFeedThreadgate.ListRule>
    )[] = [];

    // If set to nobody leaves the list empty - nobody can reply
    if (whoCanReplyGlobal === 'configurable' && whoCanReplyConfigurable) {
      for (const whoCanReply of whoCanReplyConfigurable) {
        switch (whoCanReply) {
          case BlueskyWhoCanReply.Mention:
            allow.push({ $type: 'app.bsky.feed.threadgate#mentionRule' });
            break;
          case BlueskyWhoCanReply.Following:
            allow.push({ $type: 'app.bsky.feed.threadgate#followingRule' });
            break;
          case BlueskyWhoCanReply.Followers:
            allow.push({ $type: 'app.bsky.feed.threadgate#followerRule' });
            break;
          default:
            allow.push({
              $type: 'app.bsky.feed.threadgate#listRule',
              list: whoCanReply, // cid
            });
            break;
        }
      }
    }

    await agent.app.bsky.feed.threadgate.create(
      { repo: agent.session.did, rkey: new AtUri(postUri).rkey },
      { post: postUri, createdAt: new Date().toISOString(), allow },
    );
  }

  private async createPostgate(agent: LoggedInAgent, postUri: string) {
    await agent.app.bsky.feed.postgate.create(
      { repo: agent.session.did, rkey: new AtUri(postUri).rkey },
      {
        post: postUri,
        createdAt: new Date().toISOString(),
        embeddingRules: [{ $type: 'app.bsky.feed.postgate#disableRule' }],
      },
    );
  }

  private async uploadEmbeds(
    agent: LoggedInAgent,
    files: PostingFile[],
    cancellationToken: CancellationToken,
  ): Promise<$Typed<AppBskyEmbedImages.Main> | $Typed<AppBskyEmbedVideo.Main>> {
    // Bluesky supports either images or a video as an embed
    // GIFs must be treated as video on bsky
    const fileCount = this.countFileTypes(files);

    if (fileCount.videos === 0 && fileCount.gifs === 0) {
      const uploadedImages: AppBskyEmbedImages.Image[] = [];
      for (const file of files) {
        cancellationToken.throwIfAborted();

        const altText = file.metadata.altText || '';
        const ref = await this.uploadImage(agent, file);

        uploadedImages.push({
          image: ref,
          alt: altText,
          aspectRatio: { height: file.height, width: file.width },
        });
      }

      return { images: uploadedImages, $type: 'app.bsky.embed.images' };
    }

    for (const file of files) {
      cancellationToken.throwIfAborted();

      if (
        file.fileType === FileType.VIDEO ||
        file.fileType === FileType.IMAGE
      ) {
        // Only IMAGE file type left is a GIF
        const altText = file.metadata.altText || '';
        await this.checkVideoUploadLimits(agent);
        const ref = await this.uploadVideo(agent, file);
        return {
          video: ref,
          alt: altText,
          $type: 'app.bsky.embed.video',
          aspectRatio: { width: file.width, height: file.height },
        };
      }
    }

    throw new Error('No files to upload found');
  }

  private async uploadImage(
    agent: LoggedInAgent,
    file: PostingFile,
  ): Promise<BlobRef> {
    const blobUpload = await agent.uploadBlob(file.buffer, {
      encoding: file.mimeType,
    });

    if (blobUpload.success) {
      // response has blob.ref
      return blobUpload.data.blob;
    }

    throw new Error('Failed to upload image');
  }

  // EDIT: https://docs.bsky.app/docs/tutorials/video#recommended-method
  // Its recommeneded by bsky to go this way
  // The way it works is simple, you get token from pds and then pass it to 3th party service
  // That compresses video and uploads it to said pds for you while you are quering status

  // There's video methods in the API, but they are utterly non-functional in
  // many ways: wrong lexicon entries and overeager validation thereof that
  // prevents passing required parameters, picking the wrong host to upload to
  // (must be video.bsky.app, NOT some bsky.network host that'll just 404 at the
  // path) and not doing the proper service authentication dance. So we instead
  // follow what the website does here, which is the way that actually works.
  // We also use the same inconsistent header capitalization as they do.
  private async checkVideoUploadLimits(agent: LoggedInAgent): Promise<void> {
    const token = await this.getAuthToken(
      agent,
      'did:web:video.bsky.app',
      'app.bsky.video.getUploadLimits',
    );

    const url = 'https://video.bsky.app/xrpc/app.bsky.video.getUploadLimits';
    const req: RequestInit = {
      method: 'GET',
      headers: {
        Accept: '*/*',
        authorization: `Bearer ${token}`,
        'atproto-accept-labelers': 'did:plc:ar7c4by46qjdydhdevvrndac;redact',
      },
    };
    const uploadLimits =
      await this.checkFetchResult<AppBskyVideoGetUploadLimits.OutputSchema>(
        fetch(url, req),
      ).catch((err) => {
        this.logger.error(err);
        throw new Error('Getting video upload limits failed', { cause: err });
      });

    this.logger.debug(`Upload limits: ${JSON.stringify(uploadLimits)}`);
    if (!uploadLimits.canUpload) {
      throw new Error(`Not allowed to upload: ${uploadLimits.message}`);
    }
  }

  private async uploadVideo(
    agent: LoggedInAgent,
    file: PostingFile,
  ): Promise<BlobRef> {
    const token = await this.getAuthToken(
      agent,
      `did:web:${agent.pdsUrl.hostname}`,
      'com.atproto.repo.uploadBlob',
    );
    const did = encodeURIComponent(agent.session.did);
    const name = encodeURIComponent(this.generateVideoName());
    const url = `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?did=${did}&name=${name}`;
    const req: RequestInit = {
      method: 'POST',
      body: file.buffer as RequestInit['body'],
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': file.mimeType,
      },
    };
    // Uploading an already-processed video returns 409 conflict, but a valid
    // response that contains a job id at top level.
    const videoUpload = await this.checkFetchResult<
      JobStatus | AppBskyVideoUploadVideo.OutputSchema
    >(fetch(url, req), true).catch((err) => {
      this.logger.error(err);
      throw new Error('Checking video processing status failed', {
        cause: err,
      });
    });
    this.logger.debug(`Video upload: ${JSON.stringify(videoUpload)}`);
    return this.waitForVideoProcessing(
      'jobStatus' in videoUpload
        ? videoUpload?.jobStatus?.jobId
        : videoUpload?.jobId,
    );
  }

  private generateVideoName(): string {
    const characters =
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let name = '';
    for (let i = 0; i < 12; ++i) {
      name += characters[Math.floor(Math.random() * characters.length)];
    }
    return `${name}.mp4`;
  }

  private async waitForVideoProcessing(jobId: string): Promise<BlobRef> {
    const encodedJobId = encodeURIComponent(jobId);
    const url = `https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=${encodedJobId}`;
    const controller = new AbortController();
    const timeoutError = new Error(
      'Bluesky video processing timed out after 15 minutes',
    );
    const timeout = setTimeout(
      () => controller.abort(timeoutError),
      15 * 60 * 1000,
    );
    try {
      let jobStatus: JobStatus;
      do {
        await delay(4000, undefined, { signal: controller.signal });
        this.logger.debug(`Polling video processing status at ${url}`);
        const req: RequestInit = {
          method: 'GET',
          signal: controller.signal,
          headers: {
            'atproto-accept-labelers':
              'did:plc:ar7c4by46qjdydhdevvrndac;redact',
          },
        };
        const res =
          await this.checkFetchResult<AppBskyVideoGetJobStatus.OutputSchema>(
            fetch(url, req),
          ).catch((err) => {
            this.logger.error(err);
            throw new Error('Checking video processing status failed', {
              cause: err,
            });
          });

        this.logger.debug(`Job status: ${JSON.stringify(res)}`);
        jobStatus = res.jobStatus;
      } while (
        jobStatus.state !== 'JOB_STATE_COMPLETED' &&
        jobStatus.state !== 'JOB_STATE_FAILED'
      );

      if (jobStatus.state === 'JOB_STATE_COMPLETED') {
        if (jobStatus.blob) return jobStatus.blob;

        throw new Error('No blob ref after video processing');
      }

      throw new Error(`Video processing failed: ${jobStatus.message}`);
    } catch (error) {
      throw controller.signal.aborted ? timeoutError : error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async checkFetchResult<T>(
    promise: Promise<Response>,
    allowConflict = false,
  ) {
    const res = await promise;
    if (
      (res.status >= 200 && res.status < 300) ||
      (allowConflict && res.status === 409)
    ) {
      try {
        const body = await res.json();
        return body as T;
      } catch (err) {
        throw new Error(`Failed to get JSON body: ${err}`);
      }
    } else {
      const body = await this.tryGetErrorBody(res);
      throw new Error(
        `Failed with status ${res.status} ${res.statusText}: ${body})}`,
      );
    }
  }

  private async getAuthToken(
    agent: LoggedInAgent,
    aud: string,
    lxm: string,
  ): Promise<string> {
    this.logger.debug(`Get auth token for ${aud}::${lxm}`);
    const auth = await agent.com.atproto.server
      .getServiceAuth({
        aud,
        lxm,
        exp: Date.now() / 1000 + 60 * 5, // 5 minutes
      })
      .catch((err) => {
        this.logger.error(err);
        throw new Error(`Auth for ${aud}::${lxm} failed`, { cause: err });
      });

    if (!auth.success) {
      throw new Error(`Auth for ${aud}::${lxm} not successful`);
    }

    return auth.data.token;
  }

  private async tryGetErrorBody(res: Response): Promise<string> {
    try {
      const body = await res.text();
      return body;
    } catch (e) {
      return `(error getting body: ${e})`;
    }
  }
}
