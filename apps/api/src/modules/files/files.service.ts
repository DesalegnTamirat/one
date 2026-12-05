import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { PrismaService } from '../../prisma/prisma.service';
import type { FileQueryDto, UploadFileMetadataDto } from './dto/files.dto';
import { S3StorageService } from './s3-storage.service';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: S3StorageService,
  ) {}

  async upload(
    organizationId: string,
    actorUserId: string,
    file: Express.Multer.File | undefined,
    dto: UploadFileMetadataDto,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('File payload is required');
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException(`File exceeds maximum size of ${MAX_FILE_SIZE_BYTES} bytes`);
    }

    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException(`Unsupported or unsafe file MIME type: ${file.mimetype}`);
    }

    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, organizationId },
        select: { id: true },
      });
      if (!project) {
        throw new NotFoundException('Project not found in this organization');
      }
    }

    if (dto.taskId) {
      const task = await this.prisma.task.findFirst({
        where: { id: dto.taskId, organizationId },
        select: { id: true },
      });
      if (!task) {
        throw new NotFoundException('Task not found in this organization');
      }
    }

    const sanitizedName = this.sanitizeFileName(file.originalname);
    const storageKey = `${organizationId}/${randomUUID()}-${sanitizedName}`;
    const checksumSha256 = createHash('sha256').update(file.buffer).digest('hex');

    await this.storage.putObject(storageKey, file.buffer, file.mimetype);

    const record = await this.prisma.fileObject.create({
      data: {
        organizationId,
        projectId: dto.projectId,
        taskId: dto.taskId,
        uploadedByUserId: actorUserId,
        originalName: sanitizedName,
        storageKey,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        checksumSha256,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'file.uploaded',
        resourceType: 'FileObject',
        resourceId: record.id,
        metadata: {
          originalName: record.originalName,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
        },
      },
    });

    return record;
  }

  async list(organizationId: string, query: FileQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.FileObjectWhereInput = {
      organizationId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.taskId ? { taskId: query.taskId } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.fileObject.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          uploadedBy: {
            select: { id: true, email: true, fullName: true },
          },
        },
      }),
      this.prisma.fileObject.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getMetadata(organizationId: string, fileId: string) {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, organizationId },
      include: {
        uploadedBy: {
          select: { id: true, email: true, fullName: true },
        },
      },
    });

    if (!file) {
      throw new NotFoundException('File not found in this organization');
    }

    return file;
  }

  async getDownloadStream(
    organizationId: string,
    fileId: string,
  ): Promise<{ metadata: Awaited<ReturnType<FilesService['getMetadata']>>; stream: Readable }> {
    const metadata = await this.getMetadata(organizationId, fileId);
    const stream = await this.storage.getObjectStream(metadata.storageKey);
    return { metadata, stream };
  }

  async remove(organizationId: string, actorUserId: string, fileId: string) {
    const file = await this.getMetadata(organizationId, fileId);

    await this.storage.deleteObject(file.storageKey);
    await this.prisma.fileObject.delete({
      where: { id_organizationId: { id: fileId, organizationId } },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'file.deleted',
        resourceType: 'FileObject',
        resourceId: fileId,
        metadata: { originalName: file.originalName },
      },
    });

    return { success: true };
  }

  private sanitizeFileName(rawName: string): string {
    const base = rawName.split(/[/\\]/).pop() ?? 'file';
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    return cleaned.length > 0 ? cleaned : 'file';
  }
}
