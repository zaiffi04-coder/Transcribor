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
  return (
    <div className="ts-field">
      <label htmlFor="ts-language">Language</label>
      <select
        id="ts-language"
        className="ts-select"
        value={value}
        disabled={disabled}
        aria-describedby="ts-language-hint"
        onChange={(event) => onChange(event.target.value)}
      >
        {LANGUAGES.map((language) => (
          <option key={language.value} value={language.value}>{language.label}</option>
        ))}
      </select>
      <p id="ts-language-hint" className="ts-hint">
        {disabled ? 'Language is locked while a job is running.' : 'Auto-detect adds a short analysis pass before transcription.'}
      </p>
    </div>
  );
}
