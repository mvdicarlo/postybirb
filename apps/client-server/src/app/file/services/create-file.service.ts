// @ts-expect-error No types on npm
import * as rtf from '@iarna/rtf-to-html';
import { Injectable } from '@nestjs/common';
import {
  FileBuffer,
  FileBufferRepository,
  FileBufferRow,
  Insert,
  Select,
  SubmissionFile,
  SubmissionFileRepository,
  SubmissionFileRow,
  TransactionContext,
  withTransactionContext,
} from '@postybirb/database';
import { removeFile } from '@postybirb/fs';
import { Logger } from '@postybirb/logger';
import {
  DefaultSubmissionFileMetadata,
  FileSubmission,
  FileType,
  IFileBuffer,
} from '@postybirb/types';
import { getFileType } from '@postybirb/utils/file-type';
import { eq } from 'drizzle-orm';
import { async as hash } from 'hasha';
import { htmlToText } from 'html-to-text';
import * as mammoth from 'mammoth';
import { parse } from 'path';
import { promisify } from 'util';
import { v4 as uuid } from 'uuid';
import WordExtractor from 'word-extractor';

import { SharpInstanceManager } from '../../image-processing/sharp-instance-manager';
import { MulterFileInfo } from '../models/multer-file-info';
import { MediaUtils } from '../utils/media.util';

/**
 * A Service that defines operations for creating a SubmissionFile.
 * @class CreateFileService
 */
@Injectable()
export class CreateFileService {
  private readonly logger = Logger();

  private readonly fileBufferRepository = new FileBufferRepository();

  private readonly fileRepository = new SubmissionFileRepository();

  constructor(private readonly sharpInstanceManager: SharpInstanceManager) {}

  /**
   * Creates file entity and stores it.
   * @todo extra data (image resize per website)
   * @todo figure out what to do about non-image
   */
  public async create(
    file: MulterFileInfo,
    submission: FileSubmission,
    buf: Buffer,
  ): Promise<SubmissionFile> {
    try {
      this.logger.withMetadata(file).info(`Creating SubmissionFile entity`);

      const newSubmission = await withTransactionContext(
        this.fileRepository.db,
        async (ctx) => {
          let entity = await this.createSubmissionFile(
            ctx,
            file,
            submission,
            buf,
          );

          const fileType = getFileType(file.originalname);

          if (
            fileType === FileType.VIDEO ||
            fileType === FileType.AUDIO ||
            fileType === FileType.IMAGE
          ) {
            this.logger.info(`[Mutation] Populating as ${fileType}`);
            entity = await this.populateMediaFileMetadata(
              ctx,
              entity,
              file,
              buf,
              fileType,
            );
          }

          if (fileType === FileType.TEXT) {
            await this.createSubmissionTextAltFile(ctx, entity, file, buf);
          }

          const primaryFile = await this.createFileBufferEntity(
            ctx,
            entity,
            buf,
          );
          await ctx
            .getDb()
            .update(this.fileRepository.table)
            .set({ primaryFileId: primaryFile.id })
            .where(eq(this.fileRepository.table.id, entity.id));
          this.logger
            .withMetadata({ id: entity.id })
            .info('SubmissionFile Created');

          return entity;
        },
      );
      return await this.fileRepository.findByIdOrThrow(newSubmission.id);
    } catch (err) {
      this.logger.error(err);
      throw err;
    } finally {
      if (!file.origin) {
        removeFile(file.path);
      }
    }
  }

  /**
   * Populates an alt file containing text data extracted from a file.
   * Currently supports doc, docx, rtf, and plaintext.
   *
   * @param {SubmissionFile} entity
   * @param {MulterFileInfo} file
   * @param {Buffer} buf
   */
  async createSubmissionTextAltFile(
    ctx: TransactionContext,
    entity: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
  ) {
    // Default to empty string - all TEXT files get an alt file
    let altText = '';

    if (
      file.mimetype ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.originalname.toLowerCase().endsWith('.docx')
    ) {
      this.logger.info('[Mutation] Creating Alt File for Text Document: DOCX');
      altText = (await mammoth.extractRawText({ buffer: buf })).value;
    } else if (
      file.mimetype === 'application/msword' ||
      file.originalname.toLowerCase().endsWith('.doc')
    ) {
      this.logger.info('[Mutation] Creating Alt File for Text Document: DOC');
      altText = (await new WordExtractor().extract(buf)).getBody();
    } else if (
      file.mimetype === 'application/rtf' ||
      file.originalname.endsWith('.rtf')
    ) {
      this.logger.info('[Mutation] Creating Alt File for Text Document: RTF');
      const promisifiedRtf = promisify(
        rtf.fromString as (
          input: string,
          options: {
            template(_: unknown, __: unknown, content: string): string;
          },
          callback: (err: Error, result: string) => void,
        ) => void,
      );
      const rtfHtml = await promisifiedRtf(buf.toString(), {
        template(_, __, content: string) {
          return content;
        },
      });
      altText = htmlToText(rtfHtml, { wordwrap: false });
    } else if (
      file.mimetype === 'text/plain' ||
      file.originalname.endsWith('.txt')
    ) {
      this.logger.info('[Mutation] Creating Alt File for Text Document: TXT');
      altText = buf.toString();
    } else {
      this.logger.info(
        `[Mutation] Creating empty Alt File for unsupported text format: ${file.mimetype}`,
      );
    }

    const prettifiedBuf = Buffer.from(altText ?? '');
    const altFile = await this.createFileBufferEntity(
      ctx,
      entity,
      prettifiedBuf,
      {
        mimeType: 'text/plain',
        fileName: `${entity.fileName}.txt`,
      },
    );
    await ctx
      .getDb()
      .update(this.fileRepository.table)
      .set({
        altFileId: altFile.id,
        hasAltFile: true,
      })
      .where(eq(this.fileRepository.table.id, entity.id));
    this.logger.withMetadata({ id: altFile.id }).info('Alt File Created');
  }

  /**
   * Creates a SubmissionFile with pre-populated fields.
   *
   * @param {MulterFileInfo} file
   * @param {FileSubmission} submission
   * @param {Buffer} buf
   * @return {*}  {Promise<SubmissionFile>}
   */
  private async createSubmissionFile(
    ctx: TransactionContext,
    file: MulterFileInfo,
    submission: FileSubmission,
    buf: Buffer,
  ): Promise<SubmissionFile> {
    const { mimetype: mimeType, originalname, size } = file;
    const submissionFile: Insert<'SubmissionFileSchema'> = {
      submissionId: submission.id,
      mimeType,
      fileName: originalname,
      size,
      hash: await hash(buf, { algorithm: 'sha256' }),
      width: 0,
      height: 0,
      hasThumbnail: false,
      metadata: DefaultSubmissionFileMetadata(),
      order: Date.now(),
    };
    const sf = SubmissionFile.fromRows(
      (await ctx
        .getDb()
        .insert(this.fileRepository.table)
        .values(submissionFile)
        .returning()) as SubmissionFileRow[],
    );

    const entity = sf[0];
    ctx.track('SubmissionFileSchema', entity.id);
    return entity;
  }

  /**
   * Populates SubmissionFile with Image specific fields.
   * Width, Height, Thumbnail.
   *
   * @param {SubmissionFile} entity
   * @param {MulterFileInfo} file
   * @param {Buffer} buf
   * @return {*}  {Promise<void>}
   */
  private async populateMediaFileMetadata(
    ctx: TransactionContext,
    entity: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
    fileType: FileType,
  ): Promise<SubmissionFile> {
    const meta = await this.getMetadata(fileType, file, buf);

    let thumbnail;
    if (fileType === FileType.IMAGE) {
      thumbnail = await this.createFileThumbnail(ctx, entity, file, buf);
    }

    const update: Partial<Select<'SubmissionFileSchema'>> = {
      width: meta.width ?? 0,
      height: meta.height ?? 0,
      hasThumbnail: !!thumbnail,
      thumbnailId: thumbnail ? thumbnail.id : undefined,
      metadata: {
        ...entity.metadata,
        duration: 'duration' in meta ? meta.duration : 0,
        dimensions: {
          default: {
            width: meta.width ?? 0,
            height: meta.height ?? 0,
          },
        },
      },
    };

    return SubmissionFile.fromRows(
      (await ctx
        .getDb()
        .update(this.fileRepository.table)
        .set(update)
        .where(eq(this.fileRepository.table.id, entity.id))
        .returning()) as SubmissionFileRow[],
    )[0];
  }

  private async getMetadata(
    fileType: FileType,
    file: MulterFileInfo,
    buf: Buffer,
  ) {
    if (fileType === FileType.IMAGE) {
      return this.sharpInstanceManager.getMetadata(buf);
    }

    if (fileType === FileType.VIDEO || fileType === FileType.AUDIO) {
      try {
        return await MediaUtils.getMetadata(file, buf);
      } catch (e) {
        this.logger
          .withError(e)
          .error(`Failed to get metadata for ${file.filename}`);
      }
    }

    return {
      width: 0,
      height: 0,
    };
  }

  /**
   * Returns a thumbnail entity for a file.
   *
   * @param {SubmissionFile} fileEntity
   * @param {MulterFileInfo} file
   * @param {Buffer} imageBuffer - The source image buffer
   * @return {*}  {Promise<IFileBuffer>}
   */
  public async createFileThumbnail(
    ctx: TransactionContext,
    fileEntity: SubmissionFile,
    file: Pick<MulterFileInfo, 'mimetype'>,
    imageBuffer: Buffer,
  ): Promise<IFileBuffer> {
    const {
      buffer: thumbnailBuf,
      height,
      width,
      mimeType: thumbnailMimeType,
    } = await this.generateThumbnail(imageBuffer, file.mimetype);

    // Remove existing extension and add the appropriate thumbnail extension
    const fileNameWithoutExt = parse(fileEntity.fileName).name;
    const thumbnailExt = thumbnailMimeType === 'image/jpeg' ? 'jpg' : 'png';

    return this.createFileBufferEntity(ctx, fileEntity, thumbnailBuf, {
      height,
      width,
      mimeType: thumbnailMimeType,
      fileName: `thumbnail_${fileNameWithoutExt}.${thumbnailExt}`,
    });
  }

  /**
   * Generates a thumbnail for display at specific dimension requirements.
   * Delegates to the sharp worker pool for crash isolation.
   *
   * @param {Buffer} imageBuffer - The source image buffer
   * @param {string} sourceMimeType - The mimetype of the source image
   * @param {number} [preferredDimension=400] - The preferred thumbnail dimension
   */
  public async generateThumbnail(
    imageBuffer: Buffer,
    sourceMimeType: string,
    preferredDimension = 400,
  ): Promise<{
    width: number;
    height: number;
    buffer: Buffer;
    mimeType: string;
  }> {
    const result = await this.sharpInstanceManager.generateThumbnail(
      imageBuffer,
      sourceMimeType,
      'thumbnail',
      preferredDimension,
    );

    return {
      buffer: result.buffer,
      height: result.height,
      width: result.width,
      mimeType: result.mimeType,
    };
  }

  /**
   * Creates a file buffer entity for storing blob data of a file.
   */
  public async createFileBufferEntity(
    ctx: TransactionContext,
    fileEntity: SubmissionFile,
    buf: Buffer,
    opts: Partial<Select<'FileBufferSchema'>> = {},
  ): Promise<FileBuffer> {
    const { mimeType, height, width, fileName } = fileEntity;
    const data: Insert<'FileBufferSchema'> = {
      id: uuid(),
      buffer: buf,
      submissionFileId: fileEntity.id,
      height,
      width,
      fileName,
      mimeType,
      size: buf.length,
      ...opts,
    };

    const result = FileBuffer.fromRows(
      (await ctx
        .getDb()
        .insert(this.fileBufferRepository.table)
        .values(data)
        .returning()) as FileBufferRow[],
    )[0];

    ctx.track('FileBufferSchema', result.id);
    return result;
  }
}
