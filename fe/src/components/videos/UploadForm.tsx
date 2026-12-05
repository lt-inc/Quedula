'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { uploadVideo } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Meter from '@/components/ui/Meter';

const ACCEPTED = ['video/mp4', 'video/quicktime', 'video/webm'];
const MAX_SIZE = 500 * 1024 * 1024; // 500 MB

/** Which part of the form an error belongs to, so it shows beside that part. */
type ErrorAt = 'file' | 'title' | 'upload';

export default function UploadForm() {
  const router = useRouter();
  const t = useTranslations('uploadForm');
  const { formatBytes } = useFormatters();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtags, setHashtags] = useState('');

  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<{ at: ErrorAt; text: string } | null>(null);
  const [success, setSuccess] = useState(false);

  // Each object URL holds the file in memory until revoked: drop the old one when the
  // preview changes and the last one when the form goes away.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const redirect = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(redirect.current), []);

  function acceptFile(f: File) {
    if (!ACCEPTED.includes(f.type)) {
      setError({ at: 'file', text: t('errors.unsupportedFormat') });
      return;
    }
    if (f.size > MAX_SIZE) {
      setError({ at: 'file', text: t('errors.fileTooLarge', { max: formatBytes(MAX_SIZE) }) });
      return;
    }
    setError(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  }

  function clearFile() {
    setFile(null);
    setPreview(null);
    setTitle('');
    if (inputRef.current) inputRef.current.value = '';
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    const f = e.dataTransfer.files[0];
    if (f) acceptFile(f);
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) acceptFile(f);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError({ at: 'file', text: t('errors.noFile') });
      return;
    }
    if (!title.trim()) {
      setError({ at: 'title', text: t('errors.titleRequired') });
      return;
    }

    setError(null);
    setUploading(true);
    setProgress(0);

    try {
      const created = await uploadVideo(file, title.trim(), description.trim(), hashtags.trim(), (p) => {
        setProgress(p.percent);
      });
      setSuccess(true);
      redirect.current = setTimeout(() => router.push(`/schedule?video=${encodeURIComponent(created.id)}`), 1200);
    } catch (e) {
      setError({ at: 'upload', text: (e as Error).message });
      setUploading(false);
    }
  }

  const pick = () => inputRef.current?.click();

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div>
        <div
          className={cn(
            'drag-zone p-10 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus',
            !preview && 'cursor-pointer hover:bg-paper-3 active:bg-paper',
            dragging && 'active',
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={preview ? undefined : pick}
          onKeyDown={
            preview
              ? undefined
              : (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    pick();
                  }
                }
          }
          role={preview ? undefined : 'button'}
          tabIndex={preview ? undefined : 0}
          aria-describedby={error?.at === 'file' ? 'upload-file-error' : undefined}
        >
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED.join(',')}
            className="hidden"
            onChange={onInputChange}
          />

          {preview ? (
            <div className="flex flex-col items-center gap-3">
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              <video
                src={preview}
                controls
                className="max-h-48 bg-paper outline outline-1 -outline-offset-1 outline-rule-2"
              />
              <p className="flex flex-wrap justify-center gap-x-3 text-xs text-muted">
                <span className="text-ink-2 break-all">{file?.name}</span>
                <span className="tabular-nums">{formatBytes(file?.size ?? 0)}</span>
              </p>
              {!uploading && !success && (
                <Button variant="ghost" size="sm" onClick={clearFile}>
                  {t('remove')}
                </Button>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 pointer-events-none">
              <span className="flex h-12 w-12 items-center justify-center bg-paper-3 text-muted">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 22 22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M11 14V4M11 4L7 8M11 4L15 8" />
                  <path d="M4 15v2a2 2 0 002 2h10a2 2 0 002-2v-2" />
                </svg>
              </span>
              <div>
                <p className="text-sm font-medium text-ink-2">
                  {t.rich('dropPrompt', { link: (chunks) => <span className="text-accent">{chunks}</span> })}
                </p>
                <p className="text-xs text-muted mt-1">{t('dropHint')}</p>
              </div>
            </div>
          )}
        </div>
        {error?.at === 'file' && (
          <p id="upload-file-error" role="alert" className="text-sm text-error mt-2">
            {error.text}
          </p>
        )}
      </div>

      {uploading && (
        <div className="flex items-center gap-3">
          <Meter value={progress} label={t('progressLabel')} className="flex-1" />
          <span className="text-xs text-muted tabular-nums w-10 text-right">{progress}%</span>
        </div>
      )}

      <Input
        label={t('titleLabel')}
        placeholder={t('titlePlaceholder')}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          if (error?.at === 'title') setError(null);
        }}
        required
        disabled={uploading}
        error={error?.at === 'title' ? error.text : undefined}
      />

      <Input
        label={t('descriptionLabel')}
        placeholder={t('descriptionPlaceholder')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        multiline
        rows={3}
        disabled={uploading}
      />

      <Input
        label={t('hashtagsLabel')}
        placeholder={t('hashtagsPlaceholder')}
        value={hashtags}
        onChange={(e) => setHashtags(e.target.value)}
        hint={t('hashtagsHint')}
        disabled={uploading}
      />

      {error?.at === 'upload' && (
        <p role="alert" className="text-sm text-error">
          {error.text}
        </p>
      )}

      {success && (
        <p role="status" className="text-sm text-success">
          {t('success')}
        </p>
      )}

      <Button type="submit" loading={uploading} disabled={!file}>
        {t('submit')}
      </Button>
    </form>
  );
}
