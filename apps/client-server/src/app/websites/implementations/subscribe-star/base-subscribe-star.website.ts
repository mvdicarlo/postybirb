import { SelectOption } from '@postybirb/form-builder';

import {
  ImageResizeProps,
  ISubmissionFile,
  LoginResult,
  PostData,
  PostResponse,
  SimpleValidationResult,
} from '@postybirb/types';
import parse, { HTMLElement } from 'node-html-parser';
import { parse as parseFileName } from 'path';
import { v4 } from 'uuid';
import { CancellationToken } from '../../../posting/cancellation-token';
import { PostingFile } from '../../../posting/models/posting-file';
import { DataPropertyAccessibility } from '../../models/data-property-accessibility';
import { FileWebsite } from '../../models/website-modifiers/file-website';
import { MessageWebsite } from '../../models/website-modifiers/message-website';
import { Website } from '../../website';
import { SubscribeStarAccountData } from './models/subscribe-star-account-data';
import { SubscribeStarFileSubmission } from './models/subscribe-star-file-submission';
import { SubscribeStarMessageSubmission } from './models/subscribe-star-message-submission';

type SubscribeStarSession = {
  userId: string;
  csrfToken?: string;
  profileUrl?: string;
};

type SubscribeStarUploadData = {
  s3Url: string;
  s3UploadPath: string;
  authenticityToken: string;
  csrfToken: string;
};

type SubscribeStarPostResponse = {
  error: unknown;
  html: string;
  notice: string;
  page_title: unknown;
  push_state: boolean;
  return: boolean;
};

type SubscribeStarUploadItem = {
  id: number;
  original_filename: string;
  remove_path: string;
  pinned: boolean;
  group: string;
  created_at: string;
  gallery_preview_url?: string;
  preview_url?: string;
  url: string;
  width?: string;
  height?: string;
  type: string;
};

type SubscribeStarProcessFileResponse = {
  imgs_and_videos: SubscribeStarUploadItem[];
  audios: SubscribeStarUploadItem[];
  docs: SubscribeStarUploadItem[];
  processed: boolean;
};

export default abstract class BaseSubscribeStar
  extends Website<SubscribeStarAccountData, SubscribeStarSession>
  implements
    FileWebsite<SubscribeStarFileSubmission>,
    MessageWebsite<SubscribeStarMessageSubmission>
{
  protected abstract BASE_URL: string;

  public externallyAccessibleWebsiteDataProperties: DataPropertyAccessibility<SubscribeStarAccountData> =
    {
      tiers: true,
    };

  public async onLogin(): Promise<LoginResult> {
    const { body: profilePage } = await this.platform.http.get<string>(
      `${this.BASE_URL}/profile/settings`,
      {
        partition: this.accountId,
      },
    );

    const $ = parse(profilePage);
    const topBar = $.querySelector('.top_bar-user_info');
    if (topBar) {
      const username = $.querySelector('.top_bar-user_name')?.innerText.trim();
      const csrfToken = $.querySelector(
        'meta[name="csrf-token"]',
      )?.getAttribute('content');
      if (!csrfToken) {
        this.logger.warn('Failed to find csrf-token meta element during login');
        return { loggedIn: false };
      }
      const userId = topBar.querySelector('img')?.getAttribute('data-user-id');
      if (!userId) {
        this.logger.warn('Failed to find user-id img element during login');
        return { loggedIn: false };
      }
      const profileUrl = this.getProfileUrl($);
      if (!profileUrl) {
        this.logger.warn('Failed to find profile page URL during login');
        return { loggedIn: false };
      }
      this.sessionData.csrfToken = csrfToken;
      this.sessionData.userId = userId;
      this.sessionData.profileUrl = profileUrl;
      this.loadTiers($);
      return { loggedIn: true, username: username || 'unknown' };
    }

    return { loggedIn: false };
  }

  private getProfileUrl(page: HTMLElement): string | undefined {
    const selector = 'a.user_menu-item.for-star';
    let profilePath = page.querySelector(selector)?.getAttribute('href');

    if (!profilePath) {
      for (const template of page.querySelectorAll('[data-safe-html]')) {
        const templateHtml = template.getAttribute('data-safe-html');
        if (!templateHtml) {
          continue;
        }
        try {
          const html: unknown = JSON.parse(templateHtml);
          if (typeof html !== 'string') {
            continue;
          }
          profilePath = parse(html)
            .querySelector(selector)
            ?.getAttribute('href');
          if (profilePath) {
            break;
          }
        } catch {
          continue;
        }
      }
    }

    if (!profilePath) {
      return undefined;
    }

    try {
      const baseUrl = new URL(this.BASE_URL);
      const profileUrl = new URL(profilePath, baseUrl);
      if (
        profileUrl.protocol !== baseUrl.protocol ||
        profileUrl.host.replace(/^www\./, '') !==
          baseUrl.host.replace(/^www\./, '') ||
        profileUrl.username ||
        profileUrl.password ||
        profileUrl.pathname === '/'
      ) {
        return undefined;
      }
      return profileUrl.href;
    } catch {
      return undefined;
    }
  }

  private loadTiers($: HTMLElement) {
    const tiers: SelectOption[] = [
      {
        label: 'Public',
        value: 'free',
        mutuallyExclusive: true,
      },
    ];

    const tierSection = $.querySelector('.for-tier_settings');
    if (tierSection) {
      const tierItems = tierSection.querySelectorAll('.tiers-settings_item');

      tierItems.forEach((tierItem) => {
        const tierId = tierItem.getAttribute('data-id');
        const titleElement = tierItem.querySelector(
          '.tiers-settings_item-title',
        );
        const costElement = tierItem.querySelector('.tiers-settings_item-cost');

        if (tierId && titleElement && costElement) {
          const title = titleElement.textContent.trim();
          const costText = costElement.textContent.trim();

          tiers.push({
            label: `${title} (${costText})`,
            value: tierId,
          });
        }
      });
    }

    this.setWebsiteData({
      tiers,
    });
  }

  createFileModel(): SubscribeStarFileSubmission {
    return new SubscribeStarFileSubmission();
  }

  calculateImageResize(file: ISubmissionFile): ImageResizeProps | undefined {
    return undefined;
  }

  private async getPostData(): Promise<SubscribeStarUploadData> {
    const url = this.sessionData.profileUrl;
    if (!url) {
      throw new Error('Missing profile page URL. Please log in again.');
    }
    try {
      return await this.acquireUploadTokens(url);
    } catch (error) {
      this.logger.error(error as never, 'Failed to parse post data');
    }
    throw new Error('Failed to acquire post data');
  }

  private async acquireUploadTokens(
    url: string,
  ): Promise<SubscribeStarUploadData> {
    const { authenticityToken, s3UploadPath, s3Url, csrfToken } =
      await this.platform.browser.runScriptOnPage<{
        authenticityToken: string;
        s3UploadPath: string;
        s3Url: string;
        csrfToken: string;
      }>(
        this.accountId,
        url,
        `
        async function getInfo() {
          let attempt = 0;
          let out = undefined;
          while (attempt < 8 && out === undefined) {
            try {
              if (attempt > 0) {
                await new Promise((resolve) => setTimeout(resolve, 1_000));
              }

              attempt++;
              const parser = new DOMParser();
              const doc = parser.parseFromString(
                JSON.parse(
                  document
                    .querySelector(".new_post")
                    ?.querySelector(".new_post-inner")
                    ?.getAttribute("data-form-template"),
                ).replace(/\\u([0-9a-fA-F]{4})/g, (match, hex) =>
                  String.fromCharCode(parseInt(hex, 16)),
                ),
                "text/html",
              );

              const s3UploadPath = doc
                .querySelector(".post_xodal")
                .getAttribute("data-s3-upload-path");
              const s3Url = doc
                .querySelector(".post_xodal")
                .getAttribute("data-s3-url");
              const authenticityToken = [...doc.querySelectorAll("form input")]
                .find((input) => input.getAttribute("name") === "authenticity_token")
                .getAttribute("value");
              const csrfToken = document
                .querySelector('meta[name="csrf-token"]')
                .getAttribute("content");

              out = { authenticityToken, s3UploadPath, s3Url, csrfToken };
              return out;
            } catch (error) {
              console.error("Failed to get info:", error);
            }
          }

          if (out === undefined) {
            throw new Error("Failed to get info after multiple attempts");
          }

          return out;
        }


      return getInfo();
    `,
        1_000,
      );

    if (authenticityToken && s3UploadPath && s3Url && csrfToken) {
      return {
        authenticityToken,
        s3UploadPath,
        s3Url,
        csrfToken,
      };
    }

    throw new Error('Failed to acquire S3 token');
  }

  private async uploadFile(
    file: PostingFile,
    uploadData: SubscribeStarUploadData,
  ): Promise<string> {
    const { profileUrl } = this.sessionData;
    if (!profileUrl) {
      throw new Error('Missing profile page URL. Please log in again.');
    }
    const bucket = uploadData.s3Url.split('//')[1].split('.')[0];

    const signId = v4();
    const { ext } = parseFileName(file.fileName);
    const key = `${uploadData.s3UploadPath}/${signId}${ext}`;

    // Get presigned URL for upload-
    const presignUrl = `${this.BASE_URL}/presigned_url/upload?_=${Date.now()}&key=${
      key
    }&file_name=${encodeURIComponent(file.fileName)}&content_type=${
      file.mimeType
    }&bucket=${bucket}`;

    const presign = await this.platform.http.get<{
      url: string;
      fields: Record<string, string>;
      upload_id: number;
    }>(presignUrl, {
      partition: this.accountId,
    });

    PostResponse.validateBody(
      this,
      presign,
      'Failed to get presigned URL for file upload',
    );

    const uploadId = presign.body.upload_id;
    if (!Number.isSafeInteger(uploadId) || uploadId <= 0) {
      throw new Error(
        'Failed to get upload ID from SubscribeStar presign response',
      );
    }

    // Upload file to S3
    const postFile = await this.platform.http.post<string>(presign.body.url, {
      partition: this.accountId,
      type: 'multipart',
      data: {
        ...presign.body.fields,
        file: file.toPostFormat(),
        authenticity_token: uploadData.csrfToken,
      },
      headers: {
        Referer: `${this.BASE_URL}/`,
        Origin: this.BASE_URL,
        'X-CSRF-Token': uploadData.csrfToken,
      },
    });

    if (postFile.statusCode !== 204 && postFile.statusCode !== 200) {
      throw new Error(`Failed to upload file: ${postFile.statusCode}`);
    }

    const record: Record<string, string | number> = {
      upload_id: uploadId,
      authenticity_token: uploadData.csrfToken,
    };

    if (file.mimeType.startsWith('image/') && file.width && file.height) {
      record.width = file.width;
      record.height = file.height;
    }

    // Process the S3 attachment
    const processFile = await this.platform.http.post<unknown>(
      `${this.BASE_URL}/post_uploads/process_s3_attachments.json`,
      {
        partition: this.accountId,
        type: 'multipart',
        data: record,
        headers: {
          'X-CSRF-Token': uploadData.csrfToken,
          Accept: 'application/json',
          Referer: profileUrl,
        },
      },
    );

    let processFileResponse: unknown;

    if (processFile.statusCode === 404) {
      const processFileUploadHack = await this.runProcessFile(
        `/post_uploads/process_s3_attachments.json`,
        record,
      );
      processFileResponse = processFileUploadHack;
    } else {
      if (processFile.statusCode < 200 || processFile.statusCode >= 300) {
        throw new Error(`Failed to process file: ${processFile.statusCode}`);
      }
      processFileResponse = processFile.body;
    }

    this.validateProcessFileResponse(processFileResponse);
    const allUploads = [
      ...processFileResponse.imgs_and_videos,
      ...processFileResponse.audios,
      ...processFileResponse.docs,
    ];

    const uploadedItem = allUploads.find((item) => item.id === uploadId);

    if (!uploadedItem) {
      throw new Error(
        `SubscribeStar processing response is missing upload ${uploadId}`,
      );
    }

    return String(uploadedItem.id);
  }

  private validateProcessFileResponse(
    response: unknown,
  ): asserts response is SubscribeStarProcessFileResponse {
    if (
      typeof response !== 'object' ||
      response === null ||
      !('imgs_and_videos' in response) ||
      !Array.isArray(response.imgs_and_videos) ||
      !('audios' in response) ||
      !Array.isArray(response.audios) ||
      !('docs' in response) ||
      !Array.isArray(response.docs) ||
      ![
        ...response.imgs_and_videos,
        ...response.audios,
        ...response.docs,
      ].every(
        (item: unknown) =>
          typeof item === 'object' &&
          item !== null &&
          'id' in item &&
          typeof item.id === 'number' &&
          Number.isSafeInteger(item.id) &&
          item.id > 0,
      )
    ) {
      throw new Error(
        'Invalid SubscribeStar attachment-processing response: expected attachment arrays, received an error page or unexpected response',
      );
    }
  }

  private async deleteUploadedFile(fileId: string): Promise<void> {
    const url = `/post_uploads/${fileId}`;
    const cmd = `
    var xhr = new XMLHttpRequest();
    xhr.open('DELETE', '${url}', false);
    xhr.setRequestHeader("X-CSRF-Token", document.body.parentElement.innerHTML.match(/<meta name="csrf-token" content="(.*?)"/)[1]);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.send();
    return JSON.stringify({ status: xhr.status, body: xhr.responseText });
    `;

    const result = await this.platform.browser.runScriptOnPage<string>(
      this.accountId,
      this.BASE_URL,
      cmd,
      1_000,
    );

    const parsed = JSON.parse(result) as { status: number; body: string };
    if (parsed.status < 200 || parsed.status >= 300) {
      throw new Error(
        `Failed to delete uploaded file ${fileId}: ${parsed.status} ${parsed.body}`,
      );
    }
  }

  private async cleanupUploadedFiles(fileIds: string[]): Promise<void> {
    for (const fileId of fileIds) {
      try {
        await this.deleteUploadedFile(fileId);
      } catch (err) {
        this.logger.warn(
          err as never,
          `Failed to cleanup uploaded file ${fileId}`,
        );
      }
    }
  }

  private async runProcessFile(
    url: string,
    data: Record<string, unknown>,
  ): Promise<unknown> {
    const cmd = `
    const data = ${JSON.stringify(data)};
    var fd = new FormData();
    Object.entries(data).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((v) => fd.append(key, v));
      } else {
        fd.append(key, value);
      }
    });
    fd.append('authenticity_token', document.body.parentElement.innerHTML.match(/<meta name="csrf-token" content="(.*?)"/)[1]);
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '${url}', false);
    xhr.setRequestHeader("X-CSRF-Token", document.body.parentElement.innerHTML.match(/<meta name="csrf-token" content="(.*?)"/)[1]);
    xhr.send(fd);
    return JSON.stringify({ status: xhr.status, body: xhr.responseText });
    `;

    const result = await this.platform.browser.runScriptOnPage<string>(
      this.accountId,
      this.BASE_URL,
      cmd,
      1_000,
    );

    const parsed = JSON.parse(result) as { status: number; body: string };
    if (parsed.status < 200 || parsed.status >= 300) {
      throw new Error(`Failed to process file in browser: ${parsed.status}`);
    }

    const processFile: unknown = JSON.parse(parsed.body);
    if (
      typeof processFile === 'object' &&
      processFile !== null &&
      'redirect_url' in processFile &&
      processFile.redirect_url
    ) {
      throw new Error(`Failed to process file: ${processFile.redirect_url}`);
    }

    return processFile;
  }

  private async completePost(
    data: Record<string, unknown>,
  ): Promise<SubscribeStarPostResponse> {
    const cmd = `
    const data = ${JSON.stringify(data)};
    var fd = new FormData();
    Object.entries(data).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((v) => fd.append(key, v));
      } else {
        fd.append(key, value);
      }
    });
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/posts.json', false);
    xhr.setRequestHeader("X-CSRF-Token", document.body.parentElement.innerHTML.match(/<meta name="csrf-token" content="(.*?)"/)[1]);
    xhr.send(fd);
    return xhr.responseText
    `;

    const result = await this.platform.browser.runScriptOnPage<string>(
      this.accountId,
      this.BASE_URL,
      cmd,
      1_000,
    );

    if (!result) {
      throw new Error('Failed to complete post');
    }

    return JSON.parse(result);
  }

  async onPostFileSubmission(
    postData: PostData<SubscribeStarFileSubmission>,
    files: PostingFile[],
    cancellationToken: CancellationToken,
  ): Promise<PostResponse> {
    const uploadData = await this.getPostData();

    const uploadedFileIds: string[] = [];
    try {
      for (const file of files) {
        cancellationToken.throwIfAborted();
        const fileId = await this.uploadFile(file, uploadData);
        if (fileId) {
          uploadedFileIds.push(fileId);
        }
      }
    } catch (error) {
      if (uploadedFileIds.length > 0) {
        await this.cleanupUploadedFiles(uploadedFileIds);
      }
      throw error;
    }

    // Reorder files if there are multiple uploads
    if (uploadedFileIds.length > 1) {
      await this.platform.http.post(`${this.BASE_URL}/post_uploads/reorder`, {
        partition: this.accountId,
        type: 'multipart',
        data: {
          'upload_ids[]': uploadedFileIds,
        },
        headers: {
          'X-CSRF-Token': uploadData.csrfToken,
        },
      });
    }

    cancellationToken.throwIfAborted();

    try {
      const post = await this.completePost({
        authenticity_token: uploadData.authenticityToken,
        html_content: `<div>${postData.options.description}</div>`,
        pinned_uploads: '[]',
        new_editor: true,
        is_draft: '',
        'tags[]': postData.options.tags,
        has_poll: false,
        poll_options: [],
        finish_date: '',
        finish_time: '',
        'tier_ids[]': postData.options.tiers.filter((tier) => tier !== 'free'),
        posting_option: 'Publish Now',
      });

      if (post.error) {
        if (uploadedFileIds.length > 0) {
          await this.cleanupUploadedFiles(uploadedFileIds);
        }
        return PostResponse.fromWebsite(this)
          .withAdditionalInfo({
            body: post,
          })
          .withException(new Error('Failed to post'));
      }

      const $ = parse(post.html);
      const postId = $.querySelector('.post')?.getAttribute('data-id');
      if (!postId) {
        return PostResponse.fromWebsite(this).withException(
          new Error(
            'Failed to find post ID in file submission response, check to see if the post was created successfully',
          ),
        );
      }
      return PostResponse.fromWebsite(this)
        .withAdditionalInfo(post)
        .withSourceUrl(postId ? `${this.BASE_URL}/posts/${postId}` : undefined);
    } catch (error) {
      if (uploadedFileIds.length > 0) {
        await this.cleanupUploadedFiles(uploadedFileIds);
      }
      throw error;
    }
  }

  async onValidateFileSubmission(
    postData: PostData<SubscribeStarFileSubmission>,
  ): Promise<SimpleValidationResult> {
    const validator = this.createValidator<SubscribeStarFileSubmission>();

    return validator.result;
  }

  createMessageModel(): SubscribeStarMessageSubmission {
    return new SubscribeStarMessageSubmission();
  }

  async onPostMessageSubmission(
    postData: PostData<SubscribeStarMessageSubmission>,
    cancellationToken: CancellationToken,
  ): Promise<PostResponse> {
    const uploadData = await this.getPostData();

    const post = await this.completePost({
      authenticity_token: uploadData.authenticityToken,
      html_content: `<div>${postData.options.description}</div>`,
      pinned_uploads: '[]',
      new_editor: true,
      is_draft: '',
      'tags[]': postData.options.tags,
      has_poll: false,
      poll_options: [],
      finish_date: '',
      finish_time: '',
      'tier_ids[]': postData.options.tiers.filter((tier) => tier !== 'free'),
      posting_option: 'Publish Now',
    });

    if (post.error) {
      return PostResponse.fromWebsite(this)
        .withAdditionalInfo({
          body: post,
        })
        .withException(new Error('Failed to post'));
    }

    const $ = parse(post.html);
    const postId = $.querySelector('.post')?.getAttribute('data-id');
    if (!postId) {
      return PostResponse.fromWebsite(this).withException(
        new Error(
          'Failed to find post ID in file submission response, check to see if the post was created successfully',
        ),
      );
    }
    return PostResponse.fromWebsite(this)
      .withAdditionalInfo(post)
      .withSourceUrl(postId ? `${this.BASE_URL}/posts/${postId}` : undefined);
  }

  async onValidateMessageSubmission(
    postData: PostData<SubscribeStarMessageSubmission>,
  ): Promise<SimpleValidationResult> {
    const validator = this.createValidator<SubscribeStarMessageSubmission>();

    return validator.result;
  }
}
