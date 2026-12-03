'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { uploadVideo } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useFormatters } from '@/lib/useFormatters';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';

const ACCEPTED = ['video/mp4', 'video/quicktime', 'video/webm'];
const MAX_SIZE = 500 * 1024 * 1024; // 500 MB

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
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  function acceptFile(f: File) {
    if (!ACCEPTED.includes(f.type)) {
      setError(t('errors.unsupportedFormat'));
      return;
    }
    if (f.size > MAX_SIZE) {
      setError(t('errors.fileTooLarge', { max: formatBytes(MAX_SIZE) }));
      return;
    }
    setError('');
    setFile(f);
    const url = URL.createObjectURL(f);
    setPreview(url);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) acceptFile(f);
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) acceptFile(f);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) { setError(t('errors.noFile')); return; }
    if (!title.trim()) { setError(t('errors.titleRequired')); return; }

    setError('');
    setUploading(true);
    setProgress(0);

    try {
      await uploadVideo(file, title.trim(), description.trim(), hashtags.trim(), (p) => {
        setProgress(p.percent);
      });
      setSuccess(true);
      setTimeout(() => router.push('/schedule'), 1200);
    } catch (e) {
      setError((e as Error).message);
      setUploading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Drop zone */}
      <div
        className={cn('drag-zone rounded-card p-10 text-center cursor-pointer', dragging && 'active')}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(',')}
          className="hidden"
          onChange={onInputChange}
        />

        {preview ? (
          <div className="flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video
              src={preview}
              controls
              className="max-h-48 rounded-standard border border-border-subtle"
            />
            <p className="text-xs text-text-helper">
              {file?.name} &middot; {formatBytes(file?.size ?? 0)}
            </p>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setFile(null); setPreview(null); setTitle(''); }}
              className="text-xs text-[#f87171] hover:underline"
            >
              {t('remove')}
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 pointer-events-none">
            <div className="w-12 h-12 rounded-card bg-[rgba(178,182,189,0.07)] border border-border-subtle flex items-center justify-center">
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                <path d="M11 14V4M11 4L7 8M11 4L15 8" stroke="#656a76" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M4 15v2a2 2 0 002 2h10a2 2 0 002-2v-2" stroke="#656a76" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            </div>
            <div>
              <p className="text-sm font-medium text-text-secondary">
                {t.rich('dropPrompt', { link: (chunks) => <span className="text-link-blue">{chunks}</span> })}
              </p>
              <p className="text-xs text-text-helper mt-1">{t('dropHint')}</p>
            </div>
          </div>
        )}
      </div>

      {/* Progress */}
      {uploading && (
        <div>
          <div className="progress-bar">
            <div className="progress-bar-fill" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-xs text-text-helper mt-1.5 text-right">{progress}%</p>
        </div>
      )}

      {/* Fields */}
      <Input
        label={t('titleLabel')}
        placeholder={t('titlePlaceholder')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
      />

      <Input
        label={t('descriptionLabel')}
        placeholder={t('descriptionPlaceholder')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        multiline
        rows={3}
      />

      <Input
        label={t('hashtagsLabel')}
        placeholder={t('hashtagsPlaceholder')}
        value={hashtags}
        onChange={(e) => setHashtags(e.target.value)}
        hint={t('hashtagsHint')}
      />

      {error && (
        <p className="text-sm text-[#f87171] bg-[rgba(240,82,82,0.08)] border border-[rgba(240,82,82,0.2)] rounded-standard px-3 py-2">
          {error}
        </p>
      )}

      {success && (
        <p className="text-sm text-[#4ade80] bg-[rgba(34,197,94,0.08)] border border-[rgba(34,197,94,0.2)] rounded-standard px-3 py-2">
          {t('success')}
        </p>
      )}

      <Button type="submit" loading={uploading} disabled={!file}>
        {t('submit')}
      </Button>
    </form>
  );
}
