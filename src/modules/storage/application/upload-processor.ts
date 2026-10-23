import { Injectable } from '@nestjs/common';
import sharp, { type Metadata } from 'sharp';
import { Errors } from '../../../shared/domain/errors';

export interface UploadedFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname?: string;
}

export interface ProcessedFile {
  body: Buffer;
  contentType: string;
  ext: string;
  width?: number;
  height?: number;
  size: number;
}

const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif', 'tiff', 'gif']);
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/**
 * Validates uploads by content (not by the client-supplied mime type) and
 * re-encodes images. Re-encoding drops all EXIF/GPS metadata.
 */
@Injectable()
export class UploadProcessor {
  async image(file: UploadedFile, maxEdge = 2048): Promise<ProcessedFile> {
    if (file.size > MAX_IMAGE_BYTES) throw Errors.validation('FILE_TOO_LARGE', 'Image must be 10 MB or smaller');
    let meta: Metadata;
    try {
      meta = await sharp(file.buffer).metadata();
    } catch {
      throw Errors.validation('INVALID_IMAGE', 'File is not a supported image');
    }
    if (!meta.format || !IMAGE_FORMATS.has(meta.format)) {
      throw Errors.validation('INVALID_IMAGE', 'Supported image types: JPEG, PNG, WebP, HEIC');
    }
    const { data, info } = await sharp(file.buffer, { failOn: 'error' })
      .rotate() // apply EXIF orientation before metadata is dropped
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { body: data, contentType: 'image/webp', ext: 'webp', width: info.width, height: info.height, size: data.length };
  }

  /** ID/licence/insurance documents: images are re-encoded; PDFs are accepted as-is. */
  async document(file: UploadedFile): Promise<ProcessedFile> {
    if (file.size > MAX_DOCUMENT_BYTES) throw Errors.validation('FILE_TOO_LARGE', 'Document must be 10 MB or smaller');
    if (file.buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
      return { body: file.buffer, contentType: 'application/pdf', ext: 'pdf', size: file.size };
    }
    return this.image(file, 3000);
  }
}
