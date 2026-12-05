import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@flowdesk/shared';
import type { Response } from 'express';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermissions } from '../rbac/decorators/require-permissions.decorator';
import { TenantContext, type ActiveTenant } from '../rbac/decorators/tenant-context.decorator';
import { PermissionsGuard } from '../rbac/guards/permissions.guard';
import { TenantGuard } from '../rbac/guards/tenant.guard';
import { FileQueryDto, UploadFileMetadataDto } from './dto/files.dto';
import { FilesService, MAX_FILE_SIZE_BYTES } from './files.service';

@ApiTags('files')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId/files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post()
  @RequirePermissions(Permission.FILE_WRITE)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a file to tenant-isolated S3-compatible storage' })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  upload(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadFileMetadataDto,
  ) {
    return this.filesService.upload(tenant.organizationId, user.userId, file, dto);
  }

  @Get()
  @RequirePermissions(Permission.FILE_READ)
  @ApiOperation({ summary: 'List file metadata in the organization' })
  list(@TenantContext() tenant: ActiveTenant, @Query() query: FileQueryDto) {
    return this.filesService.list(tenant.organizationId, query);
  }

  @Get(':fileId')
  @RequirePermissions(Permission.FILE_READ)
  @ApiOperation({ summary: 'Get file metadata' })
  getMetadata(
    @TenantContext() tenant: ActiveTenant,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ) {
    return this.filesService.getMetadata(tenant.organizationId, fileId);
  }

  @Get(':fileId/download')
  @RequirePermissions(Permission.FILE_READ)
  @ApiOperation({ summary: 'Download file content with tenant-scoped access control' })
  async download(
    @TenantContext() tenant: ActiveTenant,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { metadata, stream } = await this.filesService.getDownloadStream(
      tenant.organizationId,
      fileId,
    );

    res.set({
      'Content-Type': metadata.mimeType,
      'Content-Disposition': `attachment; filename="${metadata.originalName}"`,
      'X-Content-Type-Options': 'nosniff',
    });

    return new StreamableFile(stream);
  }

  @Delete(':fileId')
  @RequirePermissions(Permission.FILE_DELETE)
  @ApiOperation({ summary: 'Delete a file from S3 storage and database' })
  remove(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ) {
    return this.filesService.remove(tenant.organizationId, user.userId, fileId);
  }
}
