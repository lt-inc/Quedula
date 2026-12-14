# Quedula · Cinema

Quedula uses the [LT-Inc UI kit](fe/lt-ui/README.md). Run `npm install` and `npm pack ./lt-ui` from fe to build the package, then open [the catalog](fe/lt-ui/catalog.html) for both palettes, typography and interaction states.

## System

- Use the kit's namespaced tokens and components in fe/lt-ui. The Quedula adapter in fe/src/styles/tokens.css maps Tailwind roles to those tokens. Product-specific layout belongs in fe/src/styles/cinema.css.
- Manrope Variable covers Latin and Cyrillic. Use weight 800 and tight spacing for headlines, 700 for actions, and 400–550 for longer reading. Keep times and durations tabular.
- The default Cinema palette uses the existing midnight cookie value. Explicit light, dusk and system choices remain available. Let the server set both theme attributes for first paint. Test switches in the header and menu.
- Reserve lime for the main action, selected state and focus. Use visible labels for statuses. Keep errors and destructive actions distinct. The poster scrim and white caption stay constant across themes.

## Screens

- The landing page lets visitors choose a cover, platform and time. The demo lives only in memory. Keep the paid and free account limits in sync with the API documentation.
- The signed-in home leads with four recent videos, schedule filters and upcoming posts. The complete library owns search, sorting, selection and deletion. Keep account connection, upload, clips, editor, flows, scheduling, calendar, API and settings reachable through the menu.
- Opening a poster uses the native player dialog. Keep keyboard navigation and a visible close action. Scheduling from the dialog carries the video ID into the composer. Retain the platform-specific privacy, disclosure and confirmation steps.
- On small screens collapse navigation into the menu and use two columns for posters. Check 320, 375, 768 and desktop widths with both locales. Never hide actions behind hover.
- Localize copy in fe/messages. Keep the two languages aligned. Use existing guide URLs for localized documentation.

## Motion and accessibility

The active demo cover expands on selection. Stop movement under prefers-reduced-motion. Preserve keyboard focus, native input semantics and live status announcements. Cover photos are decorative, with clip names provided as accessible text. Sources are listed in fe/public/cinema/credits.txt.

## Verification

Run the production build and the Playwright Cinema tests. For local testing, point Playwright's baseURL to your local instance. These tests use mock authentication and never create real posts. Check the calendar, library, upload and API settings on a narrow screen before shipping.
