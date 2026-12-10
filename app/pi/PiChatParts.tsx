import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import Markdown from "react-markdown";
import { experimental_VoiceInputTextarea as VoiceInputTextarea } from "@get-bb/plugin-sdk/app";
import { Button } from "../../vendor/components/ui/button.js";
import { cn } from "../../vendor/lib/utils.js";
import type { PiTranscriptMessage } from "./pi-reply.js";
import {
  AttachIcon,
  CloseIcon,
  SavedIcon,
  SendIcon,
  StopIcon,
  TemporaryIcon,
} from "./pi-icons.js";

export type PiMode = "temporary" | "saved";

const ICON_BUTTON = "size-8 rounded-lg";

/* ------------------------------------------------------------------ header */

export function PiHeader({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 @lg:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  );
}

const modes: { value: PiMode; label: string; hint: string; icon: typeof TemporaryIcon }[] = [
  { value: "temporary", label: "Временный", hint: "Не сохраняется в истории BB", icon: TemporaryIcon },
  { value: "saved", label: "Сохранять", hint: "Чат появится в истории Pi", icon: SavedIcon },
];

/** The one control that picks how a new conversation is kept. Radio semantics, arrow keys move. */
export function PiModeSwitch({ mode, onChange, disabled }: { mode: PiMode; onChange(mode: PiMode): void; disabled?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next: PiMode = event.key === "Home" ? "temporary" : event.key === "End" ? "saved" : mode === "temporary" ? "saved" : "temporary";
    onChange(next);
    refs.current[next === "temporary" ? 0 : 1]?.focus();
  }
  return (
    <div
      role="radiogroup"
      aria-label="Режим чата"
      onKeyDown={onKeyDown}
      className="inline-flex shrink-0 items-center rounded-lg border border-border bg-muted/40 p-0.5"
    >
      {modes.map((option, index) => {
        const checked = option.value === mode;
        const ModeIcon = option.icon;
        return (
          <button
            key={option.value}
            ref={(node) => { refs.current[index] = node; }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.label}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            title={option.hint}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              checked ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ModeIcon className="size-3.5 shrink-0" />
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Read-only mode label once a temporary conversation has started. */
export function TemporaryBadge() {
  return (
    <span
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-dashed border-muted-foreground/40 px-2 text-xs font-medium text-muted-foreground"
      title="Не сохраняется в истории BB и исчезнет после выхода"
    >
      <TemporaryIcon className="size-3.5 shrink-0" />
      Временный
    </span>
  );
}

export function PiIconButton({ label, onClick, children, disabled, shortcut }: {
  label: string;
  onClick(): void;
  children: ReactNode;
  disabled?: boolean;
  shortcut?: string;
}) {
  return (
    <Button asChild type="button" size="icon" variant="ghost" className={ICON_BUTTON} aria-label={label} disabled={disabled} onClick={onClick}>
      <button title={label} aria-keyshortcuts={shortcut}>{children}</button>
    </Button>
  );
}

/* ------------------------------------------------------------- attaching */

/**
 * One attach control everywhere in Pi: same paperclip, same place (left of the
 * model picker), same verb. Its name says what this chat can take: temporary
 * chats and Quick Pi send images straight to the model, saved chats upload
 * any file.
 */
export function attachLabel(imagesOnly: boolean) {
  return imagesOnly ? "Прикрепить изображения" : "Прикрепить файлы";
}

export function attachHint(imagesOnly: boolean) {
  return imagesOnly ? "Только изображения PNG, JPEG, GIF или WebP до 4 МБ" : "Файлы и изображения";
}

export function dropHint(imagesOnly: boolean) {
  return imagesOnly ? "Отпусти, чтобы прикрепить изображения" : "Отпусти, чтобы прикрепить файлы";
}

export function PiAttachButton({ imagesOnly, accept, disabled, onFiles }: {
  imagesOnly: boolean;
  accept?: string;
  disabled?: boolean;
  onFiles(files: File[]): void;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const label = attachLabel(imagesOnly);
  return (
    <>
      <input
        ref={chooser}
        type="file"
        hidden
        multiple
        accept={accept}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          onFiles(files);
        }}
      />
      <Button asChild type="button" size="icon" variant="ghost" className={ICON_BUTTON} aria-label={label} disabled={disabled}
        onClick={() => chooser.current?.click()}>
        <button data-pi-attach={imagesOnly ? "images" : "files"} title={label + ". " + attachHint(imagesOnly)} aria-describedby={hintId}>
          <AttachIcon />
          <span id={hintId} className="sr-only">{attachHint(imagesOnly)}</span>
        </button>
      </Button>
    </>
  );
}

/* -------------------------------------------------------------- transcript */

export function PiAnswer({ content }: { content: string }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed [overflow-wrap:anywhere] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:text-lg [&_h2]:text-base [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-xs [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-border [&_td]:px-2 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-5 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold">
      <Markdown skipHtml disallowedElements={["img"]}>{content}</Markdown>
    </div>
  );
}

export function PiTranscript({ messages, partial, pending, compact = false }: {
  messages: readonly PiTranscriptMessage[];
  partial: string;
  pending: boolean;
  compact?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const turns = useRef(messages.length);
  useLayoutEffect(() => {
    // Follow the reply only when a new turn starts or the reader is already at the bottom.
    const newTurn = messages.length > turns.current && messages.at(-1)?.role === "user";
    turns.current = messages.length;
    if (newTurn) stick.current = true;
    const node = list.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  }, [messages, partial, pending]);
  return (
    <div
      ref={list}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(event) => {
        const node = event.currentTarget;
        stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
      }}
    >
      <ol aria-label="Переписка" className={cn("mx-auto w-full max-w-3xl space-y-6", compact ? "px-4 py-4" : "px-4 py-6 @lg:px-6")}>
        {messages.map((message, index) => (
          <li key={index} className={message.role === "user" ? "flex flex-col items-end gap-1.5" : "min-w-0"}>
            <span className="sr-only">{message.role === "user" ? "Вы:" : "Pi:"}</span>
            {message.role === "user" ? (
              <>
                {message.previews && message.previews.length > 0 && (
                  <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
                    {message.previews.map((url, imageIndex) => (
                      <img key={imageIndex} src={url} alt={`Изображение ${imageIndex + 1}`} className="size-20 rounded-lg border border-border object-cover" />
                    ))}
                  </div>
                )}
                {message.content && (
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-secondary px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap text-secondary-foreground [overflow-wrap:anywhere]">
                    {message.content}
                  </p>
                )}
              </>
            ) : (
              <>
                <PiAnswer content={message.content} />
                {message.stopped && <p className="mt-2 text-xs text-muted-foreground">Ответ остановлен</p>}
              </>
            )}
          </li>
        ))}
        {pending && (
          <li className="min-w-0" aria-live="polite">
            <p role="status" className={partial ? "sr-only" : "flex items-center gap-2 text-sm text-muted-foreground"}>
              {!partial && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />}
              Pi отвечает…
            </p>
            {partial && <PiAnswer content={partial} />}
          </li>
        )}
      </ol>
    </div>
  );
}

/* ---------------------------------------------------------------- composer */

export interface PiComposerAttachment {
  id: string;
  name: string;
  /** Preview URL for images. */
  url?: string;
}

export interface PiComposerProps {
  mode: PiMode;
  value: string;
  onValueChange(value: string): void;
  /** Saved chats use BB's voice input; temporary text never leaves this component. */
  voice?: boolean;
  onVoiceActiveChange?(active: boolean): void;
  attachments: readonly PiComposerAttachment[];
  onRemoveAttachment(id: string): void;
  onAddFiles(files: File[]): void;
  /** `accept` for the file chooser; temporary chats take images only. */
  accept?: string;
  busy: boolean;
  canSend: boolean;
  showStop: boolean;
  stopDisabled?: boolean;
  onStop(): void;
  onSubmit(): void;
  picker: ReactNode;
  error: string | null;
  onRetry?: () => void;
  onDismissError?: () => void;
  status?: string | null;
  placeholder: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  compact?: boolean;
}

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Accept files dropped anywhere on a chat surface (header, transcript,
 * backdrop) and keep the browser from opening them instead.
 */
export function fileDropProps(onFiles: ((files: File[]) => void) | null) {
  return {
    onDragOver(event: DragEvent) {
      // An inner surface (the composer, the Quick window) already took it.
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = onFiles ? "copy" : "none";
    },
    onDrop(event: DragEvent) {
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      onFiles?.(Array.from(event.dataTransfer.files));
    },
  };
}

export function PiComposer(props: PiComposerProps) {
  const {
    mode, value, onValueChange, voice, onVoiceActiveChange, attachments, onRemoveAttachment, onAddFiles,
    accept, busy, canSend, showStop, stopDisabled, onStop, onSubmit, picker, error, onRetry, onDismissError,
    status, placeholder, inputRef, compact,
  } = props;
  const inputId = useId();
  const errorId = useId();
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const temporary = mode === "temporary";

  const textareaProps = {
    id: inputId,
    ref: inputRef,
    className: cn(
      "block max-h-[40vh] w-full resize-none border-0 bg-transparent px-3.5 pt-3 pb-1 text-[15px] leading-relaxed shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-0",
      compact ? "min-h-11" : "min-h-14",
    ),
    style: { fieldSizing: "content" } as const,
    rows: 1,
    placeholder,
    readOnly: busy,
    "aria-describedby": error ? errorId : undefined,
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
        event.preventDefault();
        if (canSend) onSubmit();
      }
    },
    onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0 || busy) return;
      if (!event.clipboardData.getData("text/plain")) event.preventDefault();
      onAddFiles(files);
    },
  };

  return (
    <div className="w-full">
      {error && (
        <div
          id={errorId}
          role="alert"
          className="mb-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <p className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">{error}</p>
          {onRetry && (
            <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" onClick={onRetry}>
              Повторить
            </Button>
          )}
          {onDismissError && (
            <button type="button" aria-label="Скрыть ошибку" className="mt-0.5 shrink-0 rounded opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring" onClick={onDismissError}>
              <CloseIcon className="size-3.5" />
            </button>
          )}
        </div>
      )}
      {status && <p role="status" className="mb-2 px-1 text-xs text-muted-foreground">{status}</p>}
      <form
        data-pi-composer={mode}
        className={cn(
          "relative rounded-2xl border bg-card shadow-sm transition-colors focus-within:border-ring/70",
          temporary ? "border-dashed border-muted-foreground/45" : "border-input",
          dragging && "border-ring bg-accent/40",
        )}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSubmit();
        }}
        onDragEnter={(event) => {
          if (!hasFiles(event) || busy) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (!hasFiles(event) || busy) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          // Handled here; the surrounding chat surface must not add them again.
          event.stopPropagation();
          dragDepth.current = 0;
          setDragging(false);
          if (!busy) onAddFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <label htmlFor={inputId} className="sr-only">Сообщение для Pi</label>
        {attachments.length > 0 && (
          <ul aria-label="Вложения" className="flex flex-wrap gap-2 px-3 pt-3">
            {attachments.map((attachment) => (
              <li key={attachment.id} className="group/attachment relative">
                {attachment.url ? (
                  <img src={attachment.url} alt={attachment.name} title={attachment.name} className="size-14 rounded-lg border border-border object-cover" />
                ) : (
                  <span title={attachment.name} className="flex h-14 max-w-48 items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 text-xs">
                    <AttachIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{attachment.name}</span>
                  </span>
                )}
                <button
                  type="button"
                  aria-label={"Убрать " + attachment.name}
                  disabled={busy}
                  onClick={() => onRemoveAttachment(attachment.id)}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <CloseIcon className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {voice ? (
          <VoiceInputTextarea {...textareaProps} value={value} onValueChange={onValueChange} onVoiceInputActiveChange={onVoiceActiveChange} />
        ) : (
          <textarea {...textareaProps} autoComplete="off" value={value} onChange={(event) => onValueChange(event.target.value)} />
        )}
        <div className="flex items-center gap-1 px-2 pt-0.5 pb-2">
          <PiAttachButton imagesOnly={temporary} accept={accept} disabled={busy} onFiles={onAddFiles} />
          <div className="min-w-0 flex-1 [&>button]:max-w-full">{picker}</div>
          {showStop && (
            <Button asChild type="button" size="icon" variant="outline" className={ICON_BUTTON} aria-label="Остановить ответ" disabled={stopDisabled} onClick={onStop}>
              <button title="Остановить ответ"><StopIcon /></button>
            </Button>
          )}
          {/* A temporary turn is one request at a time; a saved thread takes follow-ups while it works. */}
          {!(showStop && temporary) && (
            <Button asChild type="submit" size="icon" className={ICON_BUTTON} disabled={!canSend} aria-label="Отправить">
              <button title="Отправить (Enter)"><SendIcon /></button>
            </Button>
          )}
        </div>
        {dragging && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl text-sm font-medium text-foreground">
            {dropHint(temporary)}
          </div>
        )}
      </form>
    </div>
  );
}
