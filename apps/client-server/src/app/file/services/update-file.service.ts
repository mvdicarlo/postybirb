/* eslint-disable no-param-reassign */
// @ts-expect-error No types on npm
import * as rtf from '@iarna/rtf-to-html';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FileBufferRepository,
  SubmissionFile,
  SubmissionFileRepository,
  TransactionContext,
  withTransactionContext,
} from '@postybirb/database';
import { Logger } from '@postybirb/logger';
import { EntityId, FileType } from '@postybirb/types';
import { getFileType } from '@postybirb/utils/file-type';
import { eq } from 'drizzle-orm';
import { async as hash } from 'hasha';
import { htmlToText } from 'html-to-text';
import * as mammoth from 'mammoth';
import { parse } from 'path';
import { promisify } from 'util';
import WordExtractor from 'word-extractor';
import { SharpInstanceManager } from '../../image-processing/sharp-instance-manager';
import { MulterFileInfo } from '../models/multer-file-info';
import { MediaUtils } from '../utils/media.util';
import { CreateFileService } from './create-file.service';

/**
 * A Service for updating existing SubmissionFile entities.
 */
@Injectable()
export class UpdateFileService {
  private readonly logger = Logger();

  private readonly fileRepository = new SubmissionFileRepository();

  private readonly fileBufferRepository = new FileBufferRepository();

  constructor(
    private readonly createFileService: CreateFileService,
    private readonly sharpInstanceManager: SharpInstanceManager,
  ) {}

  /**
   * Creates file entity and stores it.
   *
   * @param {MulterFileInfo} file
   * @param {MulterFileInfo} submission
   * @param {Buffer} buf
   * @param {string} target
   * @return {*}  {Promise<SubmissionFile>}
   */
  public async update(
    file: MulterFileInfo,
    submissionFileId: EntityId,
    buf: Buffer,
    target?: 'thumbnail',
  ): Promise<SubmissionFile> {
    const submissionFile = await this.findFile(submissionFileId);

    await withTransactionContext(this.fileRepository.db, async (ctx) => {
      if (target === 'thumbnail') {
        await this.replaceFileThumbnail(ctx, submissionFile, file, buf);
      } else {
        await this.replacePrimaryFile(ctx, submissionFile, file, buf);
      }
    });

    // return the latest
    return this.findFile(submissionFileId);
  }

  private async replaceFileThumbnail(
    ctx: TransactionContext,
    submissionFile: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
  ) {
    const thumbnailDetails = await this.getMetadata(FileType.IMAGE, file, buf);
    if (!thumbnailDetails) {
      throw new BadRequestException('File is not an image');
    }

    let { thumbnailId } = submissionFile;

    if (!thumbnailId) {
      // Create a new thumbnail buffer entity
      const thumbnail = await this.createFileService.createFileBufferEntity(
        ctx,
        submissionFile,
        buf,
        {
          width: thumbnailDetails.width,
          height: thumbnailDetails.height,
          mimeType: file.mimetype,
        },
      );
      thumbnailId = thumbnail.id;
    } else {
      // Update existing thumbnail buffer
      await ctx
        .getDb()
        .update(this.fileBufferRepository.table)
        .set({
          buffer: buf,
          size: buf.length,
          mimeType: file.mimetype,
          width: thumbnailDetails.width,
          height: thumbnailDetails.height,
        })
        .where(eq(this.fileBufferRepository.table.id, thumbnailId));
    }

    // Recompute hash from thumbnail buffer so the frontend cache-buster updates
    const thumbnailHash = await hash(buf, {
      algorithm: 'sha256',
    });

    await ctx
      .getDb()
      .update(this.fileRepository.table)
      .set({
        thumbnailId,
        hasCustomThumbnail: true,
        hasThumbnail: true,
        hash: thumbnailHash,
      })
      .where(eq(this.fileRepository.table.id, submissionFile.id));
  }

  async replacePrimaryFile(
    ctx: TransactionContext,
    submissionFile: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
  ) {
    return this.updateFileEntity(ctx, submissionFile, file, buf);
  }

  private async updateFileEntity(
    ctx: TransactionContext,
    submissionFile: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
  ) {
    const fileHash = await hash(buf, { algorithm: 'sha256' });

    // Only need to replace when unique file is given
    if (submissionFile.hash !== fileHash) {
      const fileType = getFileType(file.filename);
      if (
        fileType === FileType.IMAGE ||
        fileType === FileType.VIDEO ||
        fileType === FileType.AUDIO
      ) {
        await this.updateMediaFileMetadata(
          ctx,
          submissionFile,
          file,
          buf,
          fileType,
        );
      }

      // Update submission file entity
      await ctx
        .getDb()
        .update(this.fileRepository.table)
        .set({
          hash: fileHash,
          size: buf.length,
          fileName: file.filename,
          mimeType: file.mimetype,
        })
        .where(eq(this.fileRepository.table.id, submissionFile.id));

      // Just to get the latest data

      // Duplicate props to primary file
      await ctx
        .getDb()
        .update(this.fileBufferRepository.table)
        .set({
          buffer: buf,
          size: buf.length,
          fileName: file.filename,
          mimeType: file.mimetype,
        })
        .where(
          eq(this.fileBufferRepository.table.id, submissionFile.primaryFileId),
        );

      if (
        getFileType(file.originalname) === FileType.TEXT &&
        submissionFile.hasAltFile
      ) {
        const altFileText =
          (await this.repopulateTextFile(file, buf)) ||
          submissionFile?.altFile?.buffer;
        if (altFileText) {
          await ctx
            .getDb()
            .update(this.fileBufferRepository.table)
            .set({
              buffer: altFileText,
              size: altFileText.length,
            })
            .where(
              eq(this.fileBufferRepository.table.id, submissionFile.altFileId),
            );
          await ctx
            .getDb()
            .update(this.fileRepository.table)
            .set({
              hasAltFile: true,
            })
            .where(eq(this.fileRepository.table.id, submissionFile.id));
        }
      }
    }
  }

  async repopulateTextFile(
    file: MulterFileInfo,
    buf: Buffer,
  ): Promise<Buffer | null> {
    let altText: string | undefined;
    if (
      file.mimetype ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.originalname.toLowerCase().endsWith('.docx')
    ) {
      this.logger.info('[Mutation] Updating Alt File for Text Document: DOCX');
      altText = (await mammoth.extractRawText({ buffer: buf })).value;
    } else if (
      file.mimetype === 'application/msword' ||
      file.originalname.toLowerCase().endsWith('.doc')
    ) {
      this.logger.info('[Mutation] Updating Alt File for Text Document: DOC');
      altText = (await new WordExtractor().extract(buf)).getBody();
    }

    if (
      file.mimetype === 'application/rtf' ||
      file.originalname.endsWith('.rtf')
    ) {
      this.logger.info('[Mutation] Updating Alt File for Text Document: RTF');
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
    }

    if (file.mimetype === 'text/plain' || file.originalname.endsWith('.txt')) {
      this.logger.info('[Mutation] Updating Alt File for Text Document: TXT');
      altText = buf.toString();
    }

    return altText ? Buffer.from(altText) : null;
  }

  private async updateMediaFileMetadata(
    ctx: TransactionContext,
    submissionFile: SubmissionFile,
    file: MulterFileInfo,
    buf: Buffer,
    fileType: FileType,
  ) {
    const metadata = await this.getMetadata(fileType, file, buf);
    const { width, height } = metadata;
    await ctx
      .getDb()
      .update(this.fileRepository.table)
      .set({
        width,
        height,
      })
      .where(eq(this.fileRepository.table.id, submissionFile.id));

    await ctx
      .getDb()
      .update(this.fileBufferRepository.table)
      .set({
        width,
        height,
      })
      .where(
        eq(this.fileBufferRepository.table.id, submissionFile.primaryFileId),
      );

    // Reset metadata dimensions so they don't reference the old file size
    const updatedMetadata = { ...submissionFile.metadata };
    if (updatedMetadata.dimensions) {
      updatedMetadata.dimensions = {
        ...updatedMetadata.dimensions,
        default: { width, height },
      };
    }

    if ('duration' in metadata) {
      updatedMetadata.duration = metadata.duration;
    }

    await ctx
      .getDb()
      .update(this.fileRepository.table)
      .set({ metadata: updatedMetadata })
      .where(eq(this.fileRepository.table.id, submissionFile.id));

    if (submissionFile.hasThumbnail && !submissionFile.hasCustomThumbnail) {
      // Regenerate auto-thumbnail;
      const {
        buffer: thumbnailBuf,
        width: thumbnailWidth,
        height: thumbnailHeight,
        mimeType: thumbnailMimeType,
      } = await this.createFileService.generateThumbnail(buf, file.mimetype);

      const fileNameWithoutExt = parse(file.filename).name;
      const thumbnailExt = thumbnailMimeType === 'image/jpeg' ? 'jpg' : 'png';

      await ctx
        .getDb()
        .update(this.fileBufferRepository.table)
        .set({
          buffer: thumbnailBuf,
          width: thumbnailWidth,
          height: thumbnailHeight,
          size: thumbnailBuf.length,
          mimeType: thumbnailMimeType,
          fileName: `thumbnail_${fileNameWithoutExt}.${thumbnailExt}`,
        })
        .where(
          eq(this.fileBufferRepository.table.id, submissionFile.thumbnailId),
        );
    }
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
   * Returns file by Id.
   *
   * @param {EntityId} id
   */
  private async findFile(id: EntityId): Promise<SubmissionFile> {
    try {
      const entity = await this.fileRepository.findOne({
        where: (f, { eq: equals }) => equals(f.id, id),
        // !bug - https://github.com/drizzle-team/drizzle-orm/issues/3497
        // with: {
        //   thumbnail: true,
        //   primaryFile: true,
        //   altFile: true,
        // },
      });

      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return entity!;
    } catch (e) {
      this.logger.error(e);
      throw new NotFoundException(id);
    }
  }
}
