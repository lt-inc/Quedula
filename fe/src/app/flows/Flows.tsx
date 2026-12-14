'use client';

import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import Link from 'next/link';
import { apiGet, apiPost, Account, Video, getVideoPreviewUrl } from '@/lib/api';
import Button from '@/components/ui/Button';
import { fieldClasses } from '@/components/ui/Input';
import PageHeader from '@/components/ui/PageHeader';

type Item = {
  id: string;
  video_id: string;
  title: string;
  state: string;
  detail: string;
  scheduled_at?: string;
  status?: string;
};
type Flow = {
  id: string;
  account: string;
  name: string;
  source: string;
  paused: boolean;
  review: boolean;
  zone: string;
  slots: string[];
  days: number[];
  privacy: string;
  items: Item[];
};
type Snapshot = { flows: Flow[]; linked: boolean; bot: boolean; channel?: string };

export default function Flows() {
  const locale = useLocale();
  const t = (ru: string, en: string) => (locale === 'ru' ? ru : en);
  const labels: Record<string, string> = {
    manual: t('Библиотека и API', 'Library and API'),
    uploads: t('Все новые загрузки с сайта и API', 'All new web and API uploads'),
    bot: t('Видео в личном чате с ботом', 'Videos sent to the bot'),
    channel: t('Посты Telegram-канала', 'Telegram channel posts'),
    ready: t('В очереди', 'Queued'),
    review: t('На проверке', 'Review'),
    error: t('Ошибка', 'Error'),
    scheduled: t('В календаре', 'Scheduled'),
    published: t('Опубликовано', 'Published'),
    pending: t('Запланировано', 'Scheduled'),
    failed: t('Сбой', 'Failed'),
    paused: t('Пауза', 'Paused'),
    cancelled: t('Отменено', 'Cancelled'),
  };
  const [data, setData] = useState<Snapshot>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [active, setActive] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState('');
  const [name, setName] = useState('');
  const [source, setSource] = useState('manual');
  const [account, setAccount] = useState('');
  const [privacy, setPrivacy] = useState('');
  const [kids, setKids] = useState('');
  const [days, setDays] = useState([1, 2, 3, 4, 5, 6, 0]);
  const [slots, setSlots] = useState(['10:00', '18:00']);
  const [zone, setZone] = useState('UTC');
  const [review, setReview] = useState(true);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const weekdays = t('Вс Пн Вт Ср Чт Пт Сб', 'Sun Mon Tue Wed Thu Fri Sat').split(' ');
  const flow = data?.flows.find((f) => f.id === active) ?? data?.flows[0];
  const dest = accounts.find((a) => a.id === account);
  const yt = dest?.platform === 'youtube';
  const channel = (id: string) =>
    accounts.find((a) => a.id === id)?.tiktok_username ?? t('Не активен', 'Inactive');
  async function load() {
    const [snapshot, all, enabled, library] = await Promise.all([
      apiGet<Snapshot>('/flows'),
      apiGet<Account[]>('/accounts'),
      apiGet<{ account_ids: string[] }>('/auth/publishing'),
      apiGet<Video[]>('/videos'),
    ]);
    setData(snapshot);
    setVideos(library);
    setAccounts(all.filter((a) => enabled.account_ids.includes(a.id)));
    if (snapshot.linked) setLink('');
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    void load().catch((e) => setError(e.message));
    const timer = setInterval(() => {
      if (!document.hidden)
        void apiGet<Snapshot>('/flows')
          .then(setData)
          .catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, []);
  const action = (action: string, id: string) =>
    run(async () => {
      const r = await apiPost<{ added: number } | undefined>('/flows/action', {
        action,
        id,
        videos: action === 'add' ? selected : [],
      });
      if (r?.added) {
        setSelected([]);
        setNotice(t('Добавлено в очередь: ', 'Added to queue: ') + r.added);
      }
    });
  const box = 'border border-rule p-5 space-y-4 min-w-0';
  const input = fieldClasses + ' mt-2 w-full min-w-0';
  return (
    <main className="max-w-container mx-auto px-5 py-8 space-y-6 text-sm">
      <PageHeader title={t('Автопотоки', 'Publishing flows')} />
      <div className="flex flex-wrap gap-3 items-center">
        <Button disabled={busy} onClick={() => setEditing(!editing)}>
          {editing ? t('Закрыть', 'Close') : t('+ Новый поток', '+ New flow')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {})}>
          {t('Обновить', 'Refresh')}
        </Button>
        <Link href="/calendar" className="underline">
          {t('Календарь', 'Calendar')} ↗
        </Link>
        <Link href="/api-access" className="underline">
          {t('Активные каналы и лимиты', 'Active channels and quotas')} ↗
        </Link>
      </div>
      {error && (
        <p role="alert" className="text-error break-words">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}
      {data && (
        <details className={box}>
          <summary className="cursor-pointer font-medium">
            Telegram ·{' '}
            {data.linked
              ? '✓ ' + (data.channel ? '@' + data.channel : t('Подключён', 'Connected'))
              : t('Настроить бота', 'Connect bot')}
          </summary>
          <p>
            {t(
              'Отправьте боту MP4 до 20 МБ. Для импорта из своего публичного канала добавьте бота администратором и отправьте ему в личном чате /channel @username. Затем обновите страницу и создайте поток. Команда /queue показывает очередь.',
              'Send an MP4 up to 20 MB to the bot. To import from a public channel you own, make the bot an admin and send it /channel @username privately. Refresh and create a flow. Use /queue to review videos.',
            )}
          </p>
          {data.linked ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    t(
                      'Отключить Telegram и приостановить его потоки?',
                      'Disconnect and pause Telegram flows?',
                    ),
                  )
                )
                  void run(async () => {
                    await apiPost('/flows/link', { disconnect: true });
                    setLink('');
                  });
              }}
            >
              {t('Отключить', 'Disconnect')}
            </Button>
          ) : !data.bot ? (
            <p className="text-muted">
              {t('Бот ещё не настроен на сервере.', 'The bot is not configured on the server yet.')}
            </p>
          ) : link ? (
            <a href={link} target="_blank" rel="noreferrer" className="underline">
              {t('Открыть Telegram и нажать Start · 10 минут', 'Open Telegram and press Start · 10 minutes')}{' '}
              ↗
            </a>
          ) : (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => setLink((await apiPost<{ url: string }>('/flows/link', {})).url))
              }
            >
              {t('Получить ссылку', 'Get link')}
            </Button>
          )}
        </details>
      )}
      {data && !accounts.length && (
        <p>
          {t(
            'Сначала выберите каналы в разделе «Доступ к API».',
            'Choose active channels in API access first.',
          )}
        </p>
      )}
      {editing && (
        <form
          className={box}
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const f = await apiPost<{ id: string }>('/flows', {
                name,
                source,
                account,
                privacy,
                kids: yt ? kids === 'yes' : false,
                zone,
                days,
                slots,
                review,
              });
              setActive(f.id);
              setSelected([]);
              setEditing(false);
              setName('');
              setReview(true);
              setPrivacy('');
            });
          }}
        >
          <div className="grid md:grid-cols-2 gap-4">
            <label>
              {t('Название', 'Name')}
              <input
                className={input}
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              {t('Источник', 'Source')}
              <select className={input} value={source} onChange={(e) => setSource(e.target.value)}>
                {['manual', 'uploads', 'bot', 'channel'].map((k) => (
                  <option
                    key={k}
                    value={k}
                    disabled={(k === 'bot' && !data?.linked) || (k === 'channel' && !data?.channel)}
                  >
                    {labels[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Канал публикации', 'Destination')}
              <select
                required
                className={input}
                value={account}
                onChange={(e) => {
                  setAccount(e.target.value);
                  setPrivacy('');
                  setKids('');
                }}
              >
                <option value="">—</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.platform} · {a.tiktok_username}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Кто увидит видео', 'Visibility')}
              <select required className={input} value={privacy} onChange={(e) => setPrivacy(e.target.value)}>
                <option value="">—</option>
                {(yt ? ['private', 'unlisted', 'public'] : (dest?.privacy_level_options?.options ?? [])).map(
                  (k) => (
                    <option key={k}>{k}</option>
                  ),
                )}
              </select>
            </label>
            {yt && (
              <label>
                {t('Контент для детей?', 'Made for kids?')}
                <select required className={input} value={kids} onChange={(e) => setKids(e.target.value)}>
                  <option value="">—</option>
                  <option value="yes">{t('Да', 'Yes')}</option>
                  <option value="no">{t('Нет', 'No')}</option>
                </select>
              </label>
            )}
            <label>
              {t('Часовой пояс IANA', 'IANA time zone')}
              <input className={input} required value={zone} onChange={(e) => setZone(e.target.value)} />
            </label>
          </div>
          <div className="flex gap-2 flex-wrap">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button
                type="button"
                className={
                  'p-3 border border-rule ' + (days.includes(d) ? 'bg-ink text-paper' : 'text-muted')
                }
                key={d}
                aria-pressed={days.includes(d)}
                onClick={() => setDays(days.includes(d) ? days.filter((n) => n !== d) : [...days, d])}
              >
                {weekdays[d]}
              </button>
            ))}
          </div>
          <div className="flex gap-3 items-center flex-wrap">
            {slots.map((slot, i) => (
              <div className="flex gap-2" key={i}>
                <input
                  required
                  aria-label={t('Время', 'Time')}
                  className={fieldClasses}
                  type="time"
                  value={slot}
                  onChange={(e) => setSlots(slots.map((v, j) => (i === j ? e.target.value : v)))}
                />
                {slots.length > 1 && (
                  <button
                    type="button"
                    aria-label={t('Убрать время', 'Remove time')}
                    onClick={() => setSlots(slots.filter((_, j) => i !== j))}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            {slots.length < 12 && (
              <Button variant="secondary" onClick={() => setSlots([...slots, ''])}>
                {t('+ Время', '+ Time')}
              </Button>
            )}
          </div>
          <label className="block">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />{' '}
            {t('Проверять каждый ролик до планирования', 'Review each video before scheduling')}
          </label>
          {source === 'uploads' && (
            <p className="font-medium">
              {t(
                'Каждая новая загрузка с сайта и API попадёт в этот поток, даже если вы отдельно создадите публикацию. Для выборочного добавления используйте «Библиотека и API».',
                'All new web and API uploads enter this flow, even if scheduled separately. Choose Library and API for selective intake.',
              )}
            </p>
          )}
          <p className="text-muted">
            {t(
              'Поток расходует лимиты API. Заголовок видео станет подписью. Для TikTok комментарии, дуэты и сшивание отключены. Для рекламы используйте ручное планирование.',
              'Flows use API quotas. Titles become captions. TikTok comments, duets and stitching are disabled. Schedule commercial content manually.',
            )}
          </p>
          {!review && (
            <label className="block" key={source + account + privacy}>
              <input type="checkbox" required />{' '}
              {t(
                'Разрешаю публиковать выбранный контент без дополнительного подтверждения. У меня есть права на видео и музыку.',
                'I authorize automatic publication without further review and have rights to the videos and music.',
              )}
            </label>
          )}
          <Button type="submit" disabled={busy || !days.length}>
            {review
              ? t('Создать с проверкой', 'Create with review')
              : t('Включить автопубликацию', 'Enable automatic posting')}
          </Button>
        </form>
      )}
      {!flow && data && (
        <div className={box}>
          <h2 className="text-xl">{t('Из библиотеки в календарь', 'From library to calendar')}</h2>
          <p>
            {t(
              'Создайте поток, выберите дни и время. Добавьте ролики в нужном порядке. Если место занято или достигнут дневной лимит, очередь найдёт следующее доступное время.',
              'Create a flow and set posting times. Add videos in order. The queue skips occupied times and daily limits.',
            )}
          </p>
        </div>
      )}
      {flow && (
        <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <aside className="space-y-2">
            {data?.flows.map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  setActive(f.id);
                  setSelected([]);
                  setPreview('');
                }}
                className={
                  'block text-left p-4 w-full break-words ' + (f.id === flow.id ? 'bg-paper-3' : 'bg-paper-2')
                }
              >
                <strong>
                  {f.paused ? 'Ⅱ ' : '▶ '}
                  {f.name}
                </strong>
                <span className="block text-muted">
                  {channel(f.account)} · {f.review ? labels.review : t('Авто', 'Auto')}
                </span>
              </button>
            ))}
          </aside>
          <section className={box}>
            <h2 className="text-xl break-words">{flow.name}</h2>
            <p className="break-words">
              {labels[flow.source]} → {channel(flow.account)} · {flow.privacy}
            </p>
            <p>
              {flow.days.map((d) => weekdays[d]).join(' · ')}
              <br />
              {flow.slots.join(' / ')} · {flow.zone}
            </p>
            <div className="flex gap-3 flex-wrap">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void action(flow.paused ? 'resume' : 'pause', flow.id)}
              >
                {flow.paused ? t('Продолжить', 'Resume') : labels.paused}
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      t(
                        'Удалить поток и его очередь? Записи календаря сохранятся.',
                        'Delete flow and queue? Calendar entries remain.',
                      ),
                    )
                  )
                    void action('delete', flow.id);
                }}
              >
                {t('Удалить', 'Delete')}
              </Button>
            </div>
            <p className="text-muted">
              {t(
                'Пауза останавливает импорт и планирование. Уже созданные публикации отменяйте в календаре.',
                'Pause stops import and scheduling. Cancel existing posts in the calendar.',
              )}
            </p>
            {!flow.paused && (
              <details key={flow.id}>
                <summary className="cursor-pointer font-medium">
                  {t('+ Добавить из библиотеки', '+ Add from library')}
                </summary>
                <div className="my-3 max-h-60 overflow-auto">
                  {videos.map((v) => (
                    <label className="block py-2 break-words" key={v.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(v.id)}
                        disabled={flow.items.some((i) => i.video_id === v.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, v.id] : selected.filter((x) => x !== v.id),
                          )
                        }
                      />{' '}
                      {selected.includes(v.id) ? selected.indexOf(v.id) + 1 + '. ' : ''}
                      {v.title}
                    </label>
                  ))}
                </div>
                <Button
                  disabled={busy || !selected.length || selected.length > 100}
                  onClick={() => void action('add', flow.id)}
                >
                  {t('В очередь', 'Queue')} · {selected.length}/100
                </Button>
              </details>
            )}
            {flow.items.length === 100 && (
              <p>
                {t(
                  'Показаны первые 100 записей. История доступна в календаре.',
                  'Showing the first 100 items. See the calendar for history.',
                )}
              </p>
            )}
            {flow.items.length === 0 && <p className="text-muted">{t('Очередь пуста', 'Queue is empty')}</p>}
            {flow.items.map((i) => (
              <article key={i.id} className="border-t border-rule py-3 space-y-2 break-words">
                <strong>{i.title}</strong>
                <p>
                  {labels[i.status || i.state] ?? i.status ?? i.state}{' '}
                  {i.scheduled_at && new Date(i.scheduled_at).toLocaleString(locale, { timeZone: flow.zone })}
                </p>
                {i.detail && <p role="status">{i.detail}</p>}
                {i.state !== 'scheduled' && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setPreview(preview === i.id ? '' : i.id)}>
                      {t('Просмотр', 'Preview')}
                    </Button>
                    {i.state !== 'ready' && (
                      <Button disabled={busy || flow.paused} onClick={() => void action('approve', i.id)}>
                        {i.state === 'error' ? t('Повторить', 'Retry') : t('Одобрить', 'Approve')}
                      </Button>
                    )}
                    <Button variant="ghost" disabled={busy} onClick={() => void action('skip', i.id)}>
                      {t('Убрать', 'Remove')}
                    </Button>
                  </div>
                )}
                {preview === i.id && (
                  <video controls className="w-full max-h-80" src={getVideoPreviewUrl(i.video_id)} />
                )}
              </article>
            ))}
          </section>
        </div>
      )}
    </main>
  );
}
