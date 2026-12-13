import type { Locale } from '@/i18n/config';

export const schedulerGuides = {
  "free-posting-api": {
    "en": {
      "title": "Free auto-posting API for TikTok and YouTube",
      "description": "Quedula is a REST API for scheduling up to 120 posts per month with three active channels, a shared calendar and publication status tracking on the free plan.",
      "lead": "Quedula is a REST API for scheduling up to 120 posts per month with three active channels, a shared calendar and publication status tracking on the free plan.",
      "steps": [
        "Sign in through ltID, connect TikTok or YouTube under Accounts, save your channel selection in API access and create a key.",
        "Call GET /accounts with Bearer authentication. Check can_post and supported visibility. Send file and title to POST /videos/upload as multipart form data.",
        "Send POST /schedules with a unique Idempotency-Key, video_id, account_id, scheduled_at with an offset and explicit platform visibility. Use GET /schedules/{id}/status or a webhook."
      ],
      "details": [
        [
          "Can I send all 120 posts to YouTube?",
          "Free users can start up to two YouTube uploads per Pacific day. TikTok allows up to five per channel per rolling 24 hours on this plan. Shared platform limits apply."
        ],
        [
          "How do reservations work?",
          "Scheduling reserves a slot until confirmation. Cancelling before dispatch releases it. Free posts must fall within the current UTC calendar month. API uploads must fit within a 2 GiB library."
        ],
        [
          "How do I add a fourth channel?",
          "Link Telegram in ltID, join a listed FREE+ channel and verify in Quedula. Each verified subscription adds one active account while subscribed."
        ]
      ]
    },
    "ru": {
      "title": "Бесплатный API для автопостинга в TikTok и YouTube",
      "description": "Quedula позволяет планировать до 120 публикаций в месяц через REST API. Бесплатно доступны три активных канала, календарь и проверка статуса.",
      "lead": "Quedula позволяет планировать до 120 публикаций в месяц через REST API. Бесплатно доступны три активных канала, календарь и проверка статуса.",
      "steps": [
        "Войдите через ltID. В «Аккаунтах» подключите TikTok или YouTube. В «Доступе к API» выберите каналы, сохраните выбор и выпустите ключ.",
        "Вызовите GET /accounts с Bearer-ключом. Проверьте can_post и доступную приватность. Загрузите файл через POST /videos/upload с обязательными полями file и title.",
        "Отправьте POST /schedules с уникальным Idempotency-Key. Укажите video_id, account_id и scheduled_at с часовым поясом. Проверяйте GET /schedules/{id}/status или подключите вебхук."
      ],
      "details": [
        [
          "Можно ли публиковать 120 роликов только в YouTube?",
          "У бесплатного тарифа до двух загрузок YouTube за день по времени Лос-Анджелеса на пользователя. В TikTok доступно до пяти на канал за любые 24 часа. Действуют общие квоты платформ."
        ],
        [
          "Как считается лимит?",
          "Запись резервирует место до подтверждения. Отмена до отправки освобождает его. Срок для бесплатных записей ограничен текущим календарным месяцем UTC. Для загрузок через API библиотека ограничена 2 ГиБ."
        ],
        [
          "Как добавить четвёртый канал?",
          "Привяжите Telegram в ltID, подпишитесь на канал из раздела FREE+ и проверьте подписки в Quedula. Каждая подтверждённая подписка добавляет одно место на время подписки."
        ]
      ]
    }
  },
  "mcp": {
    "en": {
      "title": "MCP server for TikTok and YouTube scheduling",
      "description": "The local Quedula MCP server gives AI agents tools to upload a video, schedule a TikTok or YouTube post and check its publication status.",
      "lead": "The local Quedula MCP server gives AI agents tools to upload a video, schedule a TikTok or YouTube post and check its publication status.",
      "steps": [
        "Install Node.js 22 or later. Download quedula-mcp.mjs and create a dedicated folder of approved media.",
        "Configure a stdio server with command node and the absolute script path in args. Supply QUEDULA_API_KEY through the client secret store and QUEDULA_MEDIA_DIR in the process environment.",
        "Run list_accounts. Confirm the channel, time, metadata and visibility. Use upload_video with a relative file name and title, followed by schedule_video and get_status."
      ],
      "details": [
        [
          "How do I test the connection?",
          "Ask the agent to list your channels. If empty, save the channel selection under API access."
        ],
        [
          "Can I change a scheduled post?",
          "Find the entry with list_schedules and use update_schedule or cancel_schedule before dispatch. Preserve idempotency_key when retrying a create."
        ]
      ]
    },
    "ru": {
      "title": "MCP-сервер для публикации видео через ИИ-агента",
      "description": "Локальный MCP-сервер Quedula подключает агента к TikTok и YouTube через API. Агент может загрузить видео, запланировать пост и проверить результат.",
      "lead": "Локальный MCP-сервер Quedula подключает агента к TikTok и YouTube через API. Агент может загрузить видео, запланировать пост и проверить результат.",
      "steps": [
        "Установите Node.js 22 или новее. Скачайте quedula-mcp.mjs. Создайте отдельную папку для разрешённых к загрузке роликов.",
        "В настройках MCP-клиента укажите транспорт stdio, команду node и абсолютный путь к файлу в args. Передайте QUEDULA_API_KEY через секреты клиента, а QUEDULA_MEDIA_DIR через окружение процесса.",
        "Начните с list_accounts. Согласуйте канал, время, текст и приватность. Вызовите upload_video с относительным путём и title, затем schedule_video и get_status."
      ],
      "details": [
        [
          "Как проверить подключение?",
          "Запросите у агента список доступных каналов. Если он пуст, сохраните выбор каналов в разделе «Доступ к API»."
        ],
        [
          "Как исправить расписание?",
          "Найдите запись через list_schedules. До отправки используйте update_schedule или cancel_schedule. При повторе запроса создания сохраните исходный idempotency_key."
        ]
      ]
    }
  },
  "n8n": {
    "en": {
      "title": "Schedule TikTok and YouTube posts with n8n",
      "description": "Import a Quedula n8n workflow to collect a video through a form, upload it, schedule publication and fetch its initial status.",
      "lead": "Import a Quedula n8n workflow to collect a video through a form, upload it, schedule publication and fetch its initial status.",
      "steps": [
        "Use Import from File in n8n. Set up Header Auth named Authorization with Bearer followed by a space and your API key. Select this credential on all four HTTP Request nodes. Configure separate Basic Auth for the form.",
        "Run Check connection and copy the channel id. Open the Submit video test form, attach a file and supply title, account_id, scheduled_at with an offset and a unique request_id.",
        "Fill platform_json using an example below. For TikTok confirm supported privacy, interactions and commercial disclosures. Submitting the form schedules a real post."
      ],
      "details": [
        [
          "What if a request times out?",
          "Check the calendar first. Retry Schedule with the same video_id and request_id. Running the whole form again uploads another copy."
        ],
        [
          "Why is the status pending?",
          "Read status runs immediately. Use a webhook or another status check later for the final outcome."
        ]
      ]
    },
    "ru": {
      "title": "Автопостинг в TikTok и YouTube через n8n",
      "description": "Шаблон Quedula для n8n принимает файл через форму, загружает его, создаёт публикацию по расписанию и запрашивает первый статус.",
      "lead": "Шаблон Quedula для n8n принимает файл через форму, загружает его, создаёт публикацию по расписанию и запрашивает первый статус.",
      "steps": [
        "Скачайте JSON и выберите Import from File в n8n. Создайте Header Auth с именем Authorization и значением Bearer и вашим ключом через пробел. Выберите его во всех четырёх HTTP Request. Для формы задайте отдельный Basic Auth.",
        "Запустите Check connection и скопируйте id нужного канала. Откройте тестовую форму Submit video, добавьте файл, title, account_id, scheduled_at с часовым поясом и уникальный request_id.",
        "Заполните platform_json по образцу ниже. Для TikTok используйте разрешённую видимость и подтвердите параметры взаимодействий и рекламы. Отправка формы создаёт реальную запись."
      ],
      "details": [
        [
          "Что делать при тайм-ауте?",
          "Сначала проверьте календарь. Для повтора Schedule используйте исходный video_id и request_id. Повторный запуск всей формы загрузит новый файл."
        ],
        [
          "Почему статус pending?",
          "Read status выполняется сразу после создания. Итоговый статус придёт позже через вебхук или повторный запрос."
        ]
      ]
    }
  },
  "webhooks": {
    "en": {
      "title": "Quedula publishing status webhooks",
      "description": "Quedula sends signed HTTPS POST events on API schedule creation and status changes. Use them for CRM updates and publication notifications.",
      "lead": "Quedula sends signed HTTPS POST events on API schedule creation and status changes. Use them for CRM updates and publication notifications.",
      "steps": [
        "Save a public IPv4 HTTPS endpoint on port 443 under API access. Redirects are disabled. Store the signing secret shown once.",
        "Verify the signature using the raw request body before JSON parsing. Check timestamp freshness and deduplicate by X-Quedula-Id.",
        "Persist the event and respond with 2xx within 8 seconds. Failures retry after 1, 2, 4 and 8 minutes. Replace your signing secret when changing URLs."
      ],
      "details": [
        [
          "Which events are delivered?",
          "schedule.pending, schedule.publishing, schedule.published, schedule.failed, schedule.paused, schedule.cancelled and schedule.unconfirmed include schedule_id, video_id, account_id, platform, status, scheduled_at and occurred_at."
        ],
        [
          "Can deliveries arrive out of order?",
          "Yes. Compare occurred_at and reconcile with GET /schedules/{id}/status. Verify unconfirmed posts on the platform before retrying."
        ]
      ]
    },
    "ru": {
      "title": "Вебхуки статусов публикаций Quedula",
      "description": "Quedula отправляет подписанный HTTPS POST при создании API-публикации и смене её статуса. Получатель может обновлять CRM или отправлять уведомления.",
      "lead": "Quedula отправляет подписанный HTTPS POST при создании API-публикации и смене её статуса. Получатель может обновлять CRM или отправлять уведомления.",
      "steps": [
        "В «Доступе к API» сохраните адрес публичного IPv4-обработчика HTTPS на порту 443 без перенаправлений. Скопируйте одноразово показанный секрет.",
        "Проверьте подпись по исходным байтам тела до разбора JSON. Проверьте свежесть Unix-времени и сохраните X-Quedula-Id для защиты от повторов.",
        "После сохранения события ответьте 2xx за 8 секунд. При ошибке предусмотрены повторы через 1, 2, 4 и 8 минут. При смене URL настройте новый секрет."
      ],
      "details": [
        [
          "Какие статусы приходят?",
          "События schedule.pending, schedule.publishing, schedule.published, schedule.failed, schedule.paused, schedule.cancelled и schedule.unconfirmed содержат schedule_id, video_id, account_id, platform, status, scheduled_at и occurred_at."
        ],
        [
          "Что делать с задержкой?",
          "События могут прийти в другом порядке. Сверяйте occurred_at и GET /schedules/{id}/status. При unconfirmed проверьте платформу перед повтором."
        ]
      ]
    }
  },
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
