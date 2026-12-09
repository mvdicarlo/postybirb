import {
  CheckPathDto,
  CreateDirectoryWatcherDto,
  EntityId,
  UpdateDirectoryWatcherDto,
} from '@postybirb/types';
import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';

import { DirectoryWatcherRepository } from '@postybirb/database';
import { PostyBirbController } from '../common/controller/postybirb-controller';
import { DirectoryWatchersService } from './directory-watchers.service';

/**
 * CRUD operations on DirectoryWatchers.
 * @class DirectoryWatchersController
 */
@ApiTags('directory-watchers')
@Controller('directory-watchers')
export class DirectoryWatchersController extends PostyBirbController<DirectoryWatcherRepository> {
  constructor(readonly service: DirectoryWatchersService) {
    super(service);
  }

  @Post()
  @ApiOkResponse({ description: 'Entity created.' })
  @ApiBadRequestResponse({ description: 'Bad request made.' })
  create(@Body() createDto: CreateDirectoryWatcherDto) {
    return this.service.create(createDto).then((entity) => entity.toDTO());
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Entity updated.', type: Boolean })
  @ApiNotFoundResponse({ description: 'Entity not found.' })
  update(
    @Body() updateDto: UpdateDirectoryWatcherDto,
    @Param('id') id: EntityId,
  ) {
    return this.service.update(id, updateDto).then((entity) => entity.toDTO());
  }

  @Get(':id/files')
  @ApiOkResponse({ description: 'A page of imported files.' })
  @ApiBadRequestResponse({ description: 'Invalid page number.' })
  @ApiNotFoundResponse({ description: 'Watcher not found.' })
  listImportedFiles(
    @Param('id') id: EntityId,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  ) {
    return this.service.listImportedFiles(id, page);
  }

  @Delete(':id/files/:fileId')
  @ApiOkResponse({ description: 'Imported file forgotten.' })
  @ApiNotFoundResponse({ description: 'Watcher or imported file not found.' })
  @ApiConflictResponse({ description: 'Legacy archive check is pending.' })
  forgetImportedFile(
    @Param('id') id: EntityId,
    @Param('fileId') fileId: EntityId,
  ) {
    this.service.forgetImportedFile(id, fileId);
    return { success: true };
  }

  @Delete(':id/files')
  @ApiOkResponse({ description: 'All imported files forgotten.' })
  @ApiNotFoundResponse({ description: 'Watcher not found.' })
  @ApiConflictResponse({ description: 'Legacy archive check is pending.' })
  forgetAllImportedFiles(@Param('id') id: EntityId) {
    this.service.forgetAllImportedFiles(id);
    return { success: true };
  }

  @Post(':id/skip-legacy-backfill')
  @ApiOkResponse({ description: 'Legacy archive backfill skipped.' })
  @ApiNotFoundResponse({ description: 'Entity not found.' })
  skipLegacyBackfill(@Param('id') id: EntityId) {
    return this.service.skipLegacyBackfill(id).then((entity) => entity.toDTO());
  }

  @Post('check-path')
  @ApiOkResponse({ description: 'Path check result.' })
  @ApiBadRequestResponse({ description: 'Bad request made.' })
  checkPath(@Body() checkPathDto: CheckPathDto) {
    return this.service.checkPath(checkPathDto.path, checkPathDto);
  }
}
