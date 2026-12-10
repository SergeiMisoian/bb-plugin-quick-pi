# Upstream code

`vendor/components/ui/button.tsx`, `vendor/components/ui/motion.ts` and
`vendor/lib/utils.ts` are copied from BB's shared plugin UI
(https://github.com/get-bb/bb/tree/7b26cae79ec978fafd0a5db0e8517e94f12eb8f4,
desktop-v0.49.0, as used by `plugins/thread-list`), with imports rewritten to
relative paths. They are MIT licensed; the notice is in `LICENSE`.

`app/pi/pi-icons.tsx` draws glyphs whose paths follow Lucide
(https://lucide.dev, ISC License, Copyright (c) Lucide Contributors); the π
mark is original.
