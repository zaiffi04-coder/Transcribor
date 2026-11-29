import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDownIcon } from './Icons.tsx';

const LANGUAGES = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'it', label: 'Italian' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'nl', label: 'Dutch' },
  { value: 'pl', label: 'Polish' },
  { value: 'ru', label: 'Russian' },
  { value: 'zh', label: 'Chinese' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'ar', label: 'Arabic' },
  { value: 'hi', label: 'Hindi' },
];

interface LanguageSelectProps {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

export function LanguageSelect({ value, disabled, onChange }: LanguageSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedIndex = Math.max(0, LANGUAGES.findIndex((language) => language.value === value));
  const selected = LANGUAGES[selectedIndex];

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);
    listRef.current?.focus();

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, selectedIndex]);

  function close(restoreFocus = true) {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }

  function choose(index: number) {
    onChange(LANGUAGES[index].value);
    close();
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Enter' ||
      event.key === ' '
    ) {
      event.preventDefault();
      setActiveIndex(selectedIndex);
      setOpen(true);
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % LANGUAGES.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + LANGUAGES.length) % LANGUAGES.length);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(LANGUAGES.length - 1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(activeIndex);
      return;
    }
    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const letter = event.key.toLowerCase();
      const start = (activeIndex + 1) % LANGUAGES.length;
      const ordered = [...LANGUAGES.slice(start), ...LANGUAGES.slice(0, start)];
      const match = ordered.find((language) => language.label.toLowerCase().startsWith(letter));
      if (match) {
        event.preventDefault();
        setActiveIndex(LANGUAGES.indexOf(match));
      }
    }
  }

  return (
    <div className="ts-field" ref={rootRef}>
      <label id="ts-language-label" htmlFor="ts-language-trigger">Language</label>
      <div className="ts-select-wrap">
        <button
          id="ts-language-trigger"
          ref={triggerRef}
          type="button"
          className="ts-select-trigger"
          disabled={disabled}
          data-open={open}
          aria-labelledby="ts-language-label ts-language-value"
          aria-describedby="ts-language-hint"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? 'ts-language-listbox' : undefined}
          onClick={() => setOpen((previous) => !previous)}
          onKeyDown={onTriggerKeyDown}
        >
          <span id="ts-language-value">{selected.label}</span>
          <ChevronDownIcon className="ts-select-chevron" aria-hidden="true" />
        </button>
        {open ? (
          <ul
            id="ts-language-listbox"
            ref={listRef}
            className="ts-listbox"
            role="listbox"
            tabIndex={-1}
            aria-labelledby="ts-language-label"
            aria-activedescendant={`ts-language-option-${LANGUAGES[activeIndex].value}`}
            onKeyDown={onListKeyDown}
          >
            {LANGUAGES.map((language, index) => (
              <li
                key={language.value}
                id={`ts-language-option-${language.value}`}
                className="ts-option"
                role="option"
                aria-selected={language.value === value}
                data-active={index === activeIndex}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
              >
                {language.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <p id="ts-language-hint" className="ts-hint">
        {disabled
          ? 'Language is locked while a job is running.'
          : 'Auto-detect adds a short analysis pass before transcription.'}
      </p>
    </div>
  );
}
