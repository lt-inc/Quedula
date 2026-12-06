import type { Locale } from '@/i18n/config';

export const schedulerGuides = {
  'tiktok-scheduler': {
    en: {
      title: 'Schedule TikTok videos',
      description: 'Schedule TikTok videos with Quedula. Connect a profile, choose the publish time and visibility, and track the post in your calendar.',
      lead: 'Prepare TikTok videos in advance and see when each connected profile is due to publish.',
      steps: [
        'Open Accounts and authorize the TikTok profile you want to publish to. If you manage several profiles, verify the username before scheduling.',
        'Choose a video from your library, write the caption, and pick a time. Select one of the visibility options TikTok offers for that profile and set the interaction and disclosure options for the video.',
        'Open the calendar to check the time and status. You can edit a scheduled post before it starts publishing.',
      ],
      details: [
        ['Why is a privacy option unavailable?', 'TikTok supplies the visibility options for each profile. If your preferred setting is missing, refresh the account connection and check the options available for that profile.'],
        ['What should I check if a post fails?', 'Open the calendar entry and review its status and error. Check the account connection and the allowed video duration before scheduling again. If the result is unconfirmed, check TikTok first to avoid a duplicate.'],
        ['Can I schedule a video for several profiles?', 'Yes. Create a separate calendar post for each profile. You can set a different caption, visibility, and publish time for each one.'],
      ],
    },
    ru: {
      title: 'Отложенный постинг в TikTok',
      description: 'Как запланировать видео в TikTok через Quedula. Подключение профиля, выбор времени и приватности, проверка публикации в календаре.',
      lead: 'Подготовьте видео для TikTok заранее и смотрите в календаре, когда выйдет публикация в каждом профиле.',
      steps: [
        'Откройте «Аккаунты» и подключите профиль TikTok, из которого будете публиковать. Если профилей несколько, проверьте имя пользователя перед сохранением записи.',
        'Выберите видео из библиотеки, добавьте подпись и укажите время. Выберите приватность из вариантов, доступных этому профилю, и проверьте настройки взаимодействий и раскрытия рекламы.',
        'Проверьте дату и статус записи в календаре. Пока отправка не началась, публикацию можно отредактировать.',
      ],
      details: [
        ['Почему недоступен вариант приватности?', 'TikTok возвращает список вариантов для каждого профиля. Если нужного варианта нет, обновите подключение аккаунта и проверьте настройки этого профиля.'],
        ['Что проверить, если пост не вышел?', 'Откройте запись в календаре и посмотрите статус и ошибку. Проверьте подключение аккаунта и допустимую длительность видео. Если результат не подтверждён, сначала проверьте сам TikTok, чтобы не создать дубль.'],
        ['Можно ли поставить одно видео в несколько профилей?', 'Да. Создайте отдельную запись для каждого профиля. Для каждой публикации можно указать свою подпись, приватность и время выхода.'],
      ],
    },
  },
  'youtube-shorts-scheduler': {
    en: {
      title: 'Schedule YouTube Shorts',
      description: 'Plan YouTube Shorts and other uploads in the Quedula calendar. Connect a channel, set a publish time, and choose public, unlisted, or private visibility.',
      lead: 'Plan uploads for a YouTube channel and track publication in the same calendar as your TikTok videos.',
      steps: [
        'Connect the intended YouTube channel from Accounts. Verify the channel name if your Google account manages multiple channels.',
        'Choose the file and schedule its release. Add a title, select public, unlisted, or private visibility, and set the correct audience for the content.',
        'Track the result in the calendar. Once YouTube returns a video link, open it to check visibility and how the upload appears on the channel.',
      ],
      details: [
        ['What makes an upload a Short?', 'YouTube classifies the uploaded file. Prepare the video for the Shorts format in advance, then verify how YouTube lists it after processing.'],
        ['What does the visibility setting control?', 'You can request a public upload, an unlisted video accessible by link, or a private video. The schedule can show the visibility YouTube actually returned.'],
        ['How can I avoid an accidental duplicate?', 'Check the calendar status and YouTube Studio if processing is incomplete or the result is unconfirmed. Schedule a replacement only after you have checked the outcome.'],
      ],
    },
    ru: {
      title: 'Отложенная публикация YouTube Shorts',
      description: 'Как запланировать YouTube Shorts и другие видео через Quedula. Подключите канал, выберите дату и приватность, проверяйте статус в календаре.',
      lead: 'Запланируйте видео для YouTube и отслеживайте его выход в том же календаре, где видны публикации для TikTok.',
      steps: [
        'Подключите нужный YouTube-канал в разделе «Аккаунты». Если у Google-аккаунта несколько каналов, проверьте название выбранного канала.',
        'Выберите видео и дату. Укажите заголовок, нужную приватность и параметры аудитории. Доступны публичный ролик, доступ по ссылке и приватное видео.',
        'Отслеживайте статус в календаре. Когда YouTube вернёт ссылку, откройте её, чтобы проверить видимость и отображение ролика на канале.',
      ],
      details: [
        ['Как видео попадает в Shorts?', 'Формат определяет YouTube по загруженному файлу. Подготовьте ролик для Shorts заранее и после обработки проверьте, как он отображается в YouTube Studio.'],
        ['Где проверить фактическую приватность?', 'Выберите нужную приватность при планировании. В записи можно сверить видимость, которую вернул YouTube после загрузки.'],
        ['Как избежать случайного дубля?', 'Сначала проверьте статус записи и YouTube Studio, особенно если видео ещё обрабатывается или результат не подтверждён. Назначьте новую публикацию после проверки результата.'],
      ],
    },
  },
} as const;

export type SchedulerTopic = keyof typeof schedulerGuides;
export const schedulerTopics = Object.keys(schedulerGuides) as SchedulerTopic[];

export function schedulerGuideUrl(topic: SchedulerTopic, locale: Locale) {
  return '/guides/' + topic + (locale === 'ru' ? '/ru' : '');
}
