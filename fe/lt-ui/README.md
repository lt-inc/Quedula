# @lt-inc/ui · Cinema

Общая библиотека LT-Inc для React 18+ и обычного HTML. Стили подключаются отдельно, без Tailwind, Next.js и сетевых запросов. Каталог открывается в браузере из файла catalog.html.

## Установка

Из каталога fe после npm install выполните `npm pack ./lt-ui`. Для сборки вне Quedula установите зависимости командой `npm install` в lt-ui, затем выполните `npm pack`. В другом проекте установите архив командой `npm install ./lt-inc-ui-1.0.0.tgz`.

```tsx
import '@lt-inc/ui/styles.css'
import '@lt-inc/ui/fonts.css'
import { Button, Chip, Card, Badge, Input, Poster } from '@lt-inc/ui'

export function Project({save, busy}: {save: () => void, busy: boolean}) {
  return <section className="lt-root" data-lt-theme="cinema">
    <Card style={{padding: 'var(--lt-space-6)'}}>
      <label>Имя проекта<Input name="name" /></label>
      <Button busy={busy} onClick={save}>Сохранить</Button>
    </Card>
  </section>
}
```

В проекте без React скопируйте styles.css и tokens.css в одну папку и подключите styles.css. Оберните область в .lt-root. Тёмная тема включена изначально. Для светлой задайте data-lt-theme="light". Для собственных компонентов достаточно `@lt-inc/ui/tokens.css`.

## Айдентика

- Базовый шаг 4 px. Внутренние отступы 12–24 px, между блоками 24–32 px. --lt-radius-sm для полей, --lt-radius для карточек, --lt-pill для кнопок.
- Заголовки --lt-display, --lt-title. Основной текст --lt-body, элементы управления --lt-label, подписи --lt-caption. Импорт @lt-inc/ui/fonts.css подключает локальные файлы Manrope с кириллицей. Своё семейство можно задать переменной --lt-font. Системный шрифт служит запасным.
- Графитовый фон --lt-bg, поверхности --lt-panel и --lt-raised, текст --lt-ink, --lt-secondary и --lt-muted. Лайм --lt-accent выделяет главное действие. Сочетайте его с --lt-on-accent. В светлой теме используйте ту же семантическую пару.
- В каждом блоке выделяйте одно основное действие. Состояние передавайте текстом вместе с цветом. Полям нужны видимые подписи. Для кнопок с одной иконкой задайте aria-label.

## Контракт

| React | CSS | Параметры |
|---|---|---|
| Button | .lt-btn | variant primary, secondary, ghost или danger, size sm или md, busy отключает кнопку |
| Chip | .lt-chip | pressed управляет aria-pressed, состояние хранит приложение |
| Input | .lt-field | Нативные атрибуты, aria-invalid для ошибки. Класс подходит также для select и textarea |
| Card | .lt-card | Контейнер без заданного отступа |
| Badge | .lt-badge | tone или data-tone со значениями neutral, success, warning, error, accent |
| Poster | .lt-poster | src, duration и заголовок в children. Действие задаёт onClick |

Для ссылки используйте buttonClass(variant, size, className). Все компоненты принимают нативные атрибуты. Обработчики React в Next.js передавайте из клиентских компонентов.

Проверяйте изменения в catalog.html, в светлой и тёмной темах, с клавиатуры, при уменьшенном движении и на экранах от 320 px. При несовместимых изменениях публичных свойств или семантики переменных повышайте основную версию.
